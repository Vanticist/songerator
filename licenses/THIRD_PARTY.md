# Third-party components

Songerator is GPL-3.0-or-later. It includes or downloads the following.

## Bundled with the app

- **FFmpeg** (via ffmpeg-static / ffprobe-static): GPL; see `ffmpeg-LICENSE.txt`.
- **ONNX Runtime** (onnxruntime-node, Microsoft): MIT. Includes DirectML (Microsoft, MIT).
  https://github.com/microsoft/onnxruntime
- **wasm-audio-resampler** 2.0.0 (Guillaume Besson): MIT. https://github.com/geekuillaume/wasm-audio-resampler
  It contains **libsoxr** compiled to WebAssembly, licensed under the GNU Lesser General Public
  License 2.1 or later (https://github.com/chirlu/soxr, LICENCE). The source of the build is at
  https://github.com/geekuillaume/wasm-audio-resampler/tree/93a19febc96d03ef98bede78434d3c0989373477
  (soxr submodule 59f66fdcc7e4761f837dda8819a6f3793086544a). The file is
  `resources\app.asar.unpacked\node_modules\wasm-audio-resampler\app\soxr_wasm.wasm` and may be
  replaced with your own build of the same interface.
- **Lucide** icons (lucide-react), © Lucide Contributors (ISC; parts derived from Feather, MIT).
  https://lucide.dev
- Code ported into `src/core/jam/` (all MIT unless stated):
  - LV-Chordia's JavaScript entry (tuning, hybrid CQT, decoder, Soxr bridge), © 2023 Music X Lab
    and OpenMIRLab contributors. https://github.com/openmirlab/lv-chordia
  - The FFT from audiorective, by way of LV-Chordia.
  - Tuning estimation after librosa 0.11.0 (ISC). https://github.com/librosa/librosa
  - Beat This! preprocessing, windowing and peak picking, © 2024 Institute of Computational
    Perception, JKU Linz. https://github.com/CPJKU/beat_this

## Downloaded on first use (with your consent)

- **Beat This!** final0 model, © 2024 Institute of Computational Perception, JKU Linz: MIT
  (code and published weights). ONNX export by musetric (MIT):
  https://huggingface.co/musetric/beat-this-onnx
  Paper: Foscarin, Schlüter, Widmer, "Beat this! Accurate beat tracking without DBN
  postprocessing", ISMIR 2024.
- **LV-Chordia** five-model ensemble, © 2023 Music X Lab: MIT; ONNX export and DSP tables by
  OpenMIRLab (tables generated with librosa, ISC). License files are downloaded with the model.
  https://huggingface.co/openmirlab/lv-chordia-onnx
  Paper: Jiang, Chen, Li, Xia, "Large-Vocabulary Chord Transcription via Chord Structure
  Decomposition", ISMIR 2019.
- **HT-Demucs 6-stem** (htdemucs_6s), © Meta Platforms, Inc. and affiliates: MIT (code and
  published models, https://github.com/facebookresearch/demucs). ONNX export with fp16-stored
  weights by StemSplit (MIT): https://huggingface.co/adowu/htdemucs-6s-onnx
  Paper: Rouard, Massa, Défossez, "Hybrid Transformers for Music Source Separation", ICASSP 2023.
- **whisper.cpp** (MIT) and the Whisper models (MIT), **yt-dlp** (Unlicense).

---

MIT License (applies to the MIT components above, each with its own copyright line):

Permission is hereby granted, free of charge, to any person obtaining a copy of this software
and associated documentation files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
