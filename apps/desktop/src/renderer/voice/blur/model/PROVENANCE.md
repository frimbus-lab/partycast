# The background blur model

`selfie_segmenter_landscape.tflite` is Google MediaPipe's landscape selfie segmenter,
which background blur runs on the member's computer
([ADR 0037](../../../../../../../docs/adr/0037-background-blur-runs-on-the-members-computer-and-fails-closed.md)).
It is committed so the app never downloads it; `model.test.ts` fails if its bytes change.

- **Model:** MediaPipe SelfieSegmenter (landscape), float16, version 1.
- **Input and output:** a 144 × 256 × 3 frame; a 144 × 256 × 1 mask of the person,
  values 0 to 1.
- **Source:**
  <https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter_landscape/float16/1/selfie_segmenter_landscape.tflite>
- **Size:** 250,177 bytes.
- **SHA-256:** `490e9ea734313e0de10fa0cd9e3c6133e36ea4db2b7a49bde9ef019f72796b8e`
- **Authors:** Tingbo Hou, Siargey Pisarchyk, Karthik Raveendran (Google).
- **License:** Apache License, Version 2.0, as the model card states ("LICENSED UNDER
  Apache License, Version 2.0").
- **Model card:**
  <https://storage.googleapis.com/mediapipe-assets/Model%20Card%20MediaPipe%20Selfie%20Segmentation.pdf>,
  dated May 6, 2021 (SHA-256 of the PDF read on 2026-12-05:
  `ef2e8d350891ba71699ac1e079658e697fc8d48c0f9253922990e907ecdade60`).
- **Listed in:**
  <https://developers.google.com/edge/mediapipe/solutions/vision/image_segmenter#selfie-model>

The `latest` URL in the same folder served the same bytes on 2026-12-05. The model card
lists its intended use as segmenting people for video conferencing and augmented reality,
and rules out surveillance and identity recognition; PartyCast uses it only to blur the
member's own background, on their computer.

`NOTICE.txt` beside it travels in every installer, in `resources/licenses`
(`electron-builder.yml`); the Apache License 2.0 text is `LICENSE.txt` there.
