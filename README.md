# WordniKer

A Premiere Pro panel that transcribes your clips locally with Whisper, looks for the words in your blacklist and places markers on the timeline.

> **Early version (1.0.0).** This README is temporary.

## Features

- Local transcription: your audio is never uploaded.
- Analyzes only the parts of the source files used by the selected clips, or only what falls between In and Out.
- Fuzzy matching with adjustable tolerance and marker padding.
- Automatic or manual language selection, optional noise reduction.
- Transcription log with timeline times and similarity scores.
- Nothing keeps running in the background: the engine closes when the analysis ends.

## Requirements

- Windows
- Premiere Pro 25.6 or newer
- An internet connection for the first setup and for downloading each Whisper model
- Several GB of free disk space
- Optional: an NVIDIA GPU for faster transcription (the CPU is used otherwise)

## Installation

1. Download the `.ccx` file from **Releases** and double-click it. Creative Cloud will warn you that the plugin is not verified by Adobe.
2. Open the WordniKer panel in Premiere Pro.
3. Press **Set up** and allow the script. It downloads Python 3.12 and the required libraries. You only do this once.

## Usage

1. Select the clips on the timeline and press the reload button.
2. Edit the blacklist and press **Apply**.
3. Press **Start** and allow the engine to run. Markers named `[BL] word` are added to the timeline.

Premiere asks for your consent every time it runs a script or opens a link.

## Blacklist syntax

One entry per line:

| Entry | Matches |
|---|---|
| `word` | that word and close variations |
| `two words` | a phrase |
| `word *` | the word followed by any word |
| `wor*` | any word starting with `wor` |

## Known limitations

- Windows only.
- Clips with changed or reversed speed are not supported: their markers would be misplaced.
- Speech recognition can miss words or hear them wrong. Always check the result.

## Uninstall

Before removing the plugin, run `uninstall.bat` to delete the engine and its libraries. You find it in:

`%APPDATA%\Adobe\UXP\PluginsStorage\PPRO\<version>\External\wordniker\PluginData`

## License

MIT License with the Commons Clause (see [LICENSE](LICENSE)). You may use, modify and share WordniKer, but you may not sell it. This makes it source available, not open source.

## Third-party components

- [League Spartan](https://github.com/theleagueof/league-spartan) font: SIL Open Font License 1.1 (see `web/fonts/OFL.txt`).
- Downloaded during setup, each under its own license: Python, uv, faster-whisper and the Whisper models, PyAV, NumPy, SciPy, RapidFuzz, noisereduce and, on NVIDIA systems, NVIDIA's proprietary CUDA libraries.
- Reddit, Instagram and GitHub logos are trademarks of their owners.

## Author

[dm4H](https://github.com/dm4H)
