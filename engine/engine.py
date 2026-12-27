"""WordniKer engine: started by Start, it analyzes request.json and exits. Nothing stays running.

Only the needed parts of each source file are analyzed. Transcriptions are cached in cache.json,
so a new run with another tolerance or blacklist does not transcribe again.
"""
import gc, json, os, subprocess, sys, threading, time, traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
SR = 16000
CONTEXT = 10.0      # seconds of audio added around each clip, only to give Whisper context
DEFAULTS = {"model": "medium", "denoise": "light", "tolerance": 0.4, "pad": 0.15, "language": None}


def read(name):
    try:
        return (HERE / name).read_text(encoding="utf-8-sig")
    except OSError:
        return None


def write_json(name, data):
    tmp = HERE / (name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    for _ in range(30):
        try:
            return os.replace(tmp, HERE / name)
        except PermissionError:  # the panel is reading it right now
            time.sleep(0.1)


def add_nvidia_dll_paths():
    import importlib.util
    spec = importlib.util.find_spec("nvidia") if sys.platform == "win32" else None
    for base in (spec.submodule_search_locations if spec else []):
        for folder in Path(base).glob("*/bin"):
            os.add_dll_directory(str(folder))
            os.environ["PATH"] = str(folder) + os.pathsep + os.environ["PATH"]


def merge_intervals(spans):
    """[(start, end)] of the clips -> padded, sorted, non overlapping parts of the source."""
    out = []
    for a, b in sorted((max(0.0, a - CONTEXT), b + CONTEXT) for a, b in spans):
        if out and a <= out[-1][1]:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return out


def decode_interval(path, start, end):
    """Decode only [start, end] seconds. Returns (16 kHz mono float32, real start time)."""
    import av
    import numpy as np
    chunks, first = [], None
    with av.open(path, mode="r", metadata_errors="ignore") as box:
        stream = box.streams.audio[0]
        base = stream.start_time or 0
        zero = float(base * stream.time_base)
        if start > 1:
            box.seek(base + int((start - 1) / stream.time_base), stream=stream, backward=True)
        resampler = av.AudioResampler(format="s16", layout="mono", rate=SR)
        for frame in box.decode(stream):
            if frame.pts is None:
                continue
            t = float(frame.pts * frame.time_base) - zero
            if t >= end:
                break
            if t + frame.samples / frame.sample_rate <= start:
                continue
            first = t if first is None else first
            chunks += [f.to_ndarray()[0] for f in resampler.resample(frame)]
        chunks += [f.to_ndarray()[0] for f in resampler.resample(None)]
    if not chunks:
        return np.zeros(0, "float32"), start
    audio = np.concatenate(chunks).astype("float32") / 32768
    skip = max(0, int(round((start - first) * SR)))
    begin = max(first, start)
    return audio[skip:skip + int((end - begin) * SR)], begin


def has_audio(path):
    import av
    with av.open(path, mode="r", metadata_errors="ignore") as box:
        return bool(box.streams.audio)


def check_files(by_file, warnings):
    """Drop the files that cannot be transcribed. Returns the paths that have no audio."""
    silent = []
    for path in list(by_file):
        name = by_file[path][0]["clip_name"]
        try:
            if os.path.isfile(path):
                if has_audio(path):
                    continue
                silent.append(path)
            elif os.path.isabs(path):
                warnings.append(f"'{name}': file not found.")
            else:  # generated items such as adjustment layers have no file
                silent.append(path)
        except Exception as error:  # damaged or unsupported file
            print(path, error)
            warnings.append(f"'{name}': the file could not be read.")
        del by_file[path]
    return silent


def clean_audio(audio, level):
    if level == "off" or not len(audio):
        return audio
    from scipy.signal import butter, sosfilt
    audio = sosfilt(butter(4, 100, btype="highpass", fs=SR, output="sos"), audio).astype("float32")
    if level == "strong":
        import noisereduce
        audio = noisereduce.reduce_noise(y=audio, sr=SR, stationary=True, prop_decrease=0.9).astype("float32")
    return audio


def stamp(sec):
    cs = int(round(sec * 100))
    return f"{cs // 360000:02d}:{cs // 6000 % 60:02d}:{cs // 100 % 60:02d}.{cs % 100:02d}"


class Engine:
    def __init__(self):
        self.model, self.loaded, self.device, self.job, self.phase = None, None, None, None, None
        try:
            self.cache = json.loads(read("cache.json") or "{}")
        except ValueError:
            self.cache = {}

    def status(self, phase, pct):
        if phase != self.phase:
            print(phase, flush=True)
            self.phase = phase
        write_json("status.json", {"job_id": self.job, "phase": phase, "pct": round(pct, 1)})

    def load(self, name, device):
        if self.loaded != (name, device):
            self.status(f"Loading model '{name}' (first use downloads it)...", 0)
            from faster_whisper import WhisperModel
            self.model = None
            gc.collect()
            self.model = WhisperModel(name, device="cpu" if device == "cpu" else "auto",
                                      compute_type="int8" if device == "cpu" else "auto")
            self.loaded = (name, device)

    def analyze(self, req):
        import blacklist_matcher as bm
        cfg = dict(DEFAULTS, **json.loads(read("settings.json") or "{}"))
        entries = bm.load_blacklist(HERE / "blacklist.txt")
        if not entries:
            raise RuntimeError("The blacklist is empty.")
        by_file, warnings, found, rows, languages = {}, [], [], [], set()
        for seg in req["segments"]:
            by_file.setdefault(seg["media_path"], []).append(seg)
        silent = check_files(by_file, warnings)
        plan = {p: merge_intervals([(s["source_start"], s["source_end"]) for s in segs]) for p, segs in by_file.items()}
        total = sum(b - a for spans in plan.values() for a, b in spans) or 1
        done, started = 0.0, time.time()
        add_nvidia_dll_paths()
        for path, spans in plan.items():
            name = by_file[path][0]["clip_name"]
            key = "|".join(map(str, (path, os.path.getmtime(path), cfg["model"], cfg["denoise"], cfg["language"])))
            keys = [f"{key}|{a:.3f}|{b:.3f}" for a, b in spans]
            language = cfg["language"] or self.cache.get(key)
            if not language or any(k not in self.cache for k in keys):
                parts = []
                try:
                    for a, b in spans:
                        self.status(f"Reading audio of '{name}'...", done / total * 100)
                        audio, begin = decode_interval(path, a, b)
                        parts.append((clean_audio(audio, cfg["denoise"]), begin, b - a))
                except Exception as error:  # damaged part of a file: skip it, keep the others
                    print(path, error)
                    warnings.append(f"'{name}': the audio could not be read.")
                    continue
                self.load(cfg["model"], self.device or "auto")
                if not any(len(audio) >= SR // 10 for audio, _, _ in parts):
                    continue  # the clips lie beyond the end of the audio
                if not language:  # one detection per source file, on speech from several clips
                    import numpy as np
                    sample = np.concatenate([p[0] for p in parts])[:SR * 600]
                    language, probability, _ = self.model.detect_language(sample, vad_filter=True, language_detection_segments=4)
                    if probability < 0.6:
                        warnings.append(f"Language of '{name}' is uncertain ({language}): choose it in Settings.")
                self.cache[key] = language
                position = done
                for k, (audio, begin, length) in zip(keys, parts):
                    if len(audio) < SR // 10:
                        self.cache[k] = []
                    if k not in self.cache:
                        heard = []
                        segments, _ = self.model.transcribe(
                            audio, language=language, beam_size=5, word_timestamps=True, vad_filter=True,
                            vad_parameters={"threshold": 0.5}, condition_on_previous_text=False,
                            hallucination_silence_threshold=2.0)
                        for seg in segments:
                            heard += [(w.word.strip(), begin + w.start, begin + w.end) for w in seg.words or []]
                            self.status(f"Transcribing '{name}'...", (position + min(seg.end, length)) / total * 100)
                        self.cache[k] = heard
                    position += length
                write_json("cache.json", dict(list(self.cache.items())[-300:]))
            languages.add(language)
            words = [w for k in keys for w in self.cache[k]]
            done += sum(b - a for a, b in spans)
            for seg in by_file[path]:
                shift = seg["timeline_start"] - seg["source_start"]
                clip = seg["clip_name"]
                inside = bm.make_words([(w, a + shift, b + shift) for w, a, b in words
                                        if seg["source_start"] <= (a + b) / 2 < seg["source_end"]])
                chosen = bm.find_matches(inside, entries, cfg["tolerance"])
                found += bm.build_results(inside, chosen, cfg["pad"])
                hits = {}
                for i, size, entry, score in chosen:
                    need = bm.fuzzy_threshold(cfg["tolerance"] if entry.tolerance is None else entry.tolerance)
                    hits.update({k: f"{entry.text}\t{score:.0%}\t{need:.0%}" for k in range(i, i + size)})
                rows += [(w.start, f"{stamp(w.start)}\t{clip}\t{w.raw}\t{hits.get(k, '')}") for k, w in enumerate(inside)]
        if not languages:
            raise RuntimeError(" ".join(warnings) or "None of the selected clips has audio to analyze.")
        matches = []
        for m in sorted(found, key=lambda m: m["start"]):
            if not (matches and m["start"] - matches[-1]["start"] < 0.4 and m["blacklist_entry"] == matches[-1]["blacklist_entry"]):
                matches.append(m)
        (HERE / "logs").mkdir(exist_ok=True)
        head = [f"Language: {', '.join(sorted(languages))}   Analysis time: {time.time() - started:.1f} s",
                "TIMELINE TIME\tCLIP\tWORD\tBLACKLIST ENTRY\tSIMILARITY\tMINIMUM NEEDED"]
        (HERE / "logs" / "transcription_log.txt").write_text(
            "\n".join(head + [line for _, line in sorted(rows)]) + "\n", encoding="utf-8-sig")
        return {"matches": matches, "warnings": warnings, "silent": silent, "language": ", ".join(sorted(languages)).upper()}

    def process(self, req):
        self.job = req["job_id"]
        try:
            try:
                result = self.analyze(req)
            except RuntimeError as e:
                if self.device or not any(k in str(e).lower() for k in ("cublas", "cudnn", "cuda", "dll")):
                    raise
                print("GPU not usable, using the CPU:", e)
                self.device, self.loaded = "cpu", None
                result = self.analyze(req)
            write_json("result.json", dict(result, job_id=self.job, ok=True))
        except Exception as e:
            traceback.print_exc()
            (HERE / "engine.log").write_text(traceback.format_exc(), encoding="utf-8")
            write_json("result.json", {"job_id": self.job, "ok": False, "error": f"{type(e).__name__}: {e}"})


def beat(path, job):
    """Runs as a tiny separate process, so it keeps beating while Python is busy loading.
    It exits when the analysis ends (its stdin pipe closes) or when the window is closed."""
    threading.Thread(target=lambda: (sys.stdin.buffer.read(), os._exit(0)), daemon=True).start()
    n = 0
    while True:
        n += 1
        try:
            with open(path, "w") as file:
                file.write(f"{job}:{n}")
        except OSError:
            pass
        time.sleep(1)


def watch_cancel(job):
    while read("cancel.txt") != job:
        time.sleep(0.3)
    os._exit(0)  # Cancel button: stop at once, even in the middle of loading a model


def main():
    try:
        req = json.loads(read("request.json") or "null")
    except ValueError:
        req = None
    if not req:
        return
    (HERE / "request.json").unlink(missing_ok=True)
    job = req["job_id"]
    pulse = subprocess.Popen([sys.executable, __file__, "--beat", str(HERE / "alive.txt"), job], stdin=subprocess.PIPE)
    threading.Thread(target=watch_cancel, args=(job,), daemon=True).start()
    print("WordniKer is analyzing. This window closes by itself; closing it cancels the operation.", flush=True)
    sys.dont_write_bytecode = True  # no __pycache__ left in the folder
    sys.path.insert(0, str(HERE))
    Engine().process(req)
    pulse.kill()


if __name__ == "__main__":
    if sys.argv[1:2] == ["--beat"]:
        beat(*sys.argv[2:4])
    main()
    if sys.stdout:
        sys.stdout.flush()
    os._exit(0)  # skip GPU teardown, which can keep the window open
