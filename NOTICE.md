# What others made

## In this repository

| Part | From | License |
|---|---|---|
| `desktop/wake/mel.onnx`, `desktop/wake/ear.onnx` | [openWakeWord](https://github.com/dscripka/openWakeWord) by David Scripka. The second is based on Google's speech embedding model. Unchanged, renamed | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) |
| `desktop/wake/mohit.onnx` | Trained for this project on top of the two files above. Calls: computer-made voices. Everything else: computer-made voices, and real speech and noise from [MS-SNSD](https://github.com/microsoft/MS-SNSD), which includes the VCTK corpus (University of Edinburgh), and [ESC-50](https://github.com/karolpiczak/ESC-50) | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) |
| `desktop/voices.json` | Numbers that describe 52 computer-made voices, for comparison. Made with the [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) voices and a [Piper](https://github.com/rhasspy/piper) voice trained on [L2-ARCTIC](https://psi.engr.tamu.edu/l2-arctic-corpus/) | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), as L2-ARCTIC |
| `web/inter.woff2` | [Inter](https://github.com/rsms/inter) | SIL Open Font License, see `web/inter-LICENSE.txt` |

These files are not covered by the MIT license of the code. For commercial use, replace the wake models and `voices.json`.

## Downloaded by the installer

These are not part of this repository. Their own licenses apply; check them before you use them for something else.

- [Electron](https://github.com/electron/electron) and its packager
- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) and the models it offers: Parakeet and TitaNet by NVIDIA, Supertonic, Kokoro, WeSpeaker, Silero VAD, and a small keyword model
- [onnxruntime](https://github.com/microsoft/onnxruntime) and [tokenizers](https://github.com/huggingface/tokenizers)
- [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small)
- [Peekaboo](https://github.com/openclaw/Peekaboo)

Codex and ChatGPT belong to OpenAI, Claude belongs to Anthropic. You use them with your own account.
