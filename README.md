# WordniKer

WordniKer (or WdKr), a Premiere Pro plugin to automatically mark words in the timeline.

<img width="1096" height="714" alt="Desktop Screenshot 2026 12 27 - 16 20 03 44" src="https://github.com/user-attachments/assets/e30ef3ff-e95e-45ad-ba12-33a956099d51" />

## Features

- **Quick, reliable and local trancription**, using Whisper models directly on your pc.
- Adjustable **tolerance** and marker **padding**.
- Multiple  **language selection** with optional **noise reduction**.
- **Transcription log** with timeline times and similarity scores.
- **Nothing running in background**, the script starts and end with the transcription.

## Requirements

- Windows and Premiere Pro 25.6 or newer
- An internet connection for the first setup and for downloading each Whisper model
- Up to 6gb to install every Whisper model and libraries
- Optional: an NVIDIA GPU for faster transcription

## Installation

1. Download the latest version from the **Release** page.
2. Install the plugin how you want (there are differet methods and installer out there).
3. On Premiere open WdKr under Window>UXP Plugin>WordniKer.
4. Press **Set up** and allow the script, it will open windows console to download python 3.12 and the required libraries.
5. The first time you start the plugin with a new model (WdKr>Settings>Model) the plugin will automatically download the required files.

## Usage

<img width="1096" height="714" alt="Desktop Screenshot 2026 12 27 - 16 20 03 44" src="https://github.com/user-attachments/assets/f935f29d-5f17-4f00-baa5-590e7f46610e" />

1. Select the clips on the timeline and press the **reload** button (it will memorize the current timeline).
2. Edit the blacklist and press **Apply**.
3. Edit the settings at your will.
4. Press **Start** and allow the engine to run, closing the command prompt will stop the process.
5. Markers named `[BL] word` are added to the timeline.

## Blacklist syntax

One entry per line:

| Entry | Matches |
|---|---|
| `word` | that word and close variations |
| `two words` | a phrase |
| `word *` | the word followed by any word |
| `wor*` | any word starting with `wor` |

## Known limitations

- Clips with changed or reversed speed are not supported: their markers would be misplaced.
- Noise reduction can cause problems, disable if not satisfied.
- Speech recognition can miss words or hear them wrong. Always check the result.
- If the timeline is changed without reloading the selection the marking will be inconsistent
- The plugin uses not compiled scripts which, while remaining easily checkable for malwares, need the user to consent to several windows on premiere pro.
- If any of this windows is permantly denied the permission you may need to reinstall the plugin to let it show again.

## Uninstall

Folder 1: `%APPDATA%\Roaming\Adobe\UXP\Plugins\External\wordniker_X.Y.Z`, here you find the structure of the plugin 
Folder 2: `%APPDATA%\Local\WordniKer`, here are stored everything the plugin uses, models and libraries

In folder 1 you'll find unistall.bat to remove this folder and the registry keys created by python.
Folder 2 can be cleanly deleted with Creative Cloud or UPIA tool.

Or you could simply manually delete both.

## AI Disclosure

I used free AI to entirely vibe-code this plugin so expect bugs.
I made this plugin for two reasons:
1. **For personal use**, i literally needed this feature and I didn't have any money to spend on neither AI nor costly plugin.
2. **As a design challenge**. The entire UI, UX, Brand Identity was thought, drawn and assembled by me, no solution was taken by AI as it was used only to code what I show him.

## License

MIT License with the Commons Clause (see [LICENSE](LICENSE)). You may use, modify and share WordniKer, but you may not sell it. This makes it source available, not open source.

## Third-party components

- [League Spartan](https://github.com/theleagueof/league-spartan) font: SIL Open Font License 1.1 (see `web/fonts/OFL.txt`).
- Downloaded during setup, each under its own license: Python, uv, faster-whisper and the Whisper models, PyAV, NumPy, SciPy, RapidFuzz, noisereduce and, on NVIDIA systems, NVIDIA's proprietary CUDA libraries.
- Many SVG used and modified come from [SVGrepo] (https://www.svgrepo.com/)
- Reddit, Instagram and GitHub logos are trademarks of their owners.

