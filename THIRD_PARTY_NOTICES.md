# Third-party notices

`dsh-cloud-voice` is MIT licensed. It depends on and/or downloads the following third-party components, which keep their own licenses:

- **sherpa-onnx-node** (`^2.0.4`, including its platform-specific prebuilt binaries) — Apache License 2.0. Used to run local ONNX speech models. https://github.com/k2-fsa/sherpa-onnx
- **Paraformer-zh-small** model (`csukuangfj/sherpa-onnx-paraformer-zh-small-2024-03-09`) — converted from ModelScope `speech_paraformer_asr_nat-zh-cn-16k-common-vocab8358-onnx`; downloaded on demand. Check the upstream model card/license before redistribution or commercial use.
- **SenseVoiceSmall** model (`csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17`) — downloaded on demand. Check the upstream model card and the FunAudioLLM/SenseVoice license terms before redistribution or commercial use.
- **MeloTTS zh_en** model (`csukuangfj/vits-melo-tts-zh_en`, converted from MyShell.ai MeloTTS) — upstream MeloTTS is MIT licensed (Copyright © 2024 MyShell.ai); model downloaded on demand. Check the upstream model card/license before redistribution.
- **VITS `sherpa-onnx-vits-zh-ll`** model (`csukuangfj/sherpa-onnx-vits-zh-ll`) — downloaded on demand. Check the upstream model card and its referenced datasets/voices for license terms.

Cloud speech providers are called only with the user's own credentials and are governed by their own terms of service.
