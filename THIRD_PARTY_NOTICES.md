# Third-party notices

`dsh-cloud-voice` is MIT licensed. It depends on and/or downloads the following third-party components, which keep their own licenses:

- **sherpa-onnx-node** (`^2.0.4`, including its platform-specific prebuilt binaries) — Apache License 2.0. Used to run local ONNX speech models. https://github.com/k2-fsa/sherpa-onnx
- **SenseVoiceSmall** model (`csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17`) — downloaded on demand by the user. Check the upstream model card and the FunAudioLLM/SenseVoice repository for license terms before redistribution or commercial use.
- **VITS `sherpa-onnx-vits-zh-ll`** model (`csukuangfj/sherpa-onnx-vits-zh-ll`) — downloaded on demand by the user. Check the upstream model card and its referenced datasets/voices for license terms.

Cloud speech providers are called only with the user's own credentials and are governed by their own terms of service.
