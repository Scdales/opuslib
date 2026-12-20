#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include "opus.h"

#define CHECK(cond)                                                            \
  do {                                                                         \
    if (!(cond)) {                                                             \
      fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond);          \
      exit(1);                                                                 \
    }                                                                          \
  } while (0)

static void test_roundtrip(int sample_rate, double frame_ms, int bitrate) {
  int err = 0;
  int frame_size = (int)(sample_rate * frame_ms / 1000.0 + 0.5);

  OpusEncoder *enc = opus_encoder_create(sample_rate, 1, OPUS_APPLICATION_VOIP, &err);
  CHECK(err == OPUS_OK && enc != NULL);
  CHECK(opus_encoder_ctl(enc, OPUS_SET_BITRATE(bitrate)) == OPUS_OK);
  CHECK(opus_encoder_ctl(enc, OPUS_SET_VBR(1)) == OPUS_OK);
  CHECK(opus_encoder_ctl(enc, OPUS_SET_COMPLEXITY(10)) == OPUS_OK);
  CHECK(opus_encoder_ctl(enc, OPUS_SET_INBAND_FEC(0)) == OPUS_OK);
  CHECK(opus_encoder_ctl(enc, OPUS_SET_DTX(0)) == OPUS_OK);

  opus_int32 lookahead = 0;
  CHECK(opus_encoder_ctl(enc, OPUS_GET_LOOKAHEAD(&lookahead)) == OPUS_OK);
  CHECK(lookahead > 0);

  OpusDecoder *dec = opus_decoder_create(sample_rate, 1, &err);
  CHECK(err == OPUS_OK && dec != NULL);

  opus_int16 *pcm = (opus_int16 *)calloc((size_t)frame_size, sizeof(opus_int16));
  opus_int16 *decoded = (opus_int16 *)calloc((size_t)frame_size, sizeof(opus_int16));
  unsigned char packet[4000];
  CHECK(pcm != NULL && decoded != NULL);

  for (int frame = 0; frame < 5; frame++) {
    for (int i = 0; i < frame_size; i++) {
      double t = (double)(frame * frame_size + i) / (double)sample_rate;
      pcm[i] = (opus_int16)(12000.0 * sin(2.0 * 3.141592653589793 * 440.0 * t));
    }
    int nbytes = opus_encode(enc, pcm, frame_size, packet, (opus_int32)sizeof(packet));
    CHECK(nbytes > 0);

    int nsamples = opus_decode(dec, packet, nbytes, decoded, frame_size, 0);
    CHECK(nsamples == frame_size);
  }

  for (int i = 0; i < frame_size; i++) {
    pcm[i] = (i < frame_size / 2) ? 6000 : 0;
  }
  int tail_bytes = opus_encode(enc, pcm, frame_size, packet, (opus_int32)sizeof(packet));
  CHECK(tail_bytes > 0);
  int tail_samples = opus_decode(dec, packet, tail_bytes, decoded, frame_size, 0);
  CHECK(tail_samples == frame_size);

  free(pcm);
  free(decoded);
  opus_decoder_destroy(dec);
  opus_encoder_destroy(enc);
}

static void test_invalid_inputs(void) {
  int err = 0;
  OpusEncoder *bad_rate = opus_encoder_create(44100, 1, OPUS_APPLICATION_VOIP, &err);
  CHECK(bad_rate == NULL && err == OPUS_BAD_ARG);

  OpusEncoder *enc = opus_encoder_create(16000, 1, OPUS_APPLICATION_VOIP, &err);
  CHECK(err == OPUS_OK && enc != NULL);

  opus_int16 pcm[240] = {0};
  unsigned char packet[4000];
  int bad_frame = opus_encode(enc, pcm, 240, packet, (opus_int32)sizeof(packet));
  CHECK(bad_frame == OPUS_BAD_ARG);

  opus_encoder_destroy(enc);
}

int main(void) {
  const int sample_rates[] = {8000, 12000, 16000, 24000, 48000};
  for (size_t i = 0; i < sizeof(sample_rates) / sizeof(sample_rates[0]); i++) {
    test_roundtrip(sample_rates[i], 20.0, 24000);
  }

  const double frame_sizes[] = {2.5, 5.0, 10.0, 20.0, 40.0, 60.0};
  for (size_t i = 0; i < sizeof(frame_sizes) / sizeof(frame_sizes[0]); i++) {
    test_roundtrip(16000, frame_sizes[i], 24000);
    test_roundtrip(48000, frame_sizes[i], 32000);
  }

  test_invalid_inputs();
  printf("PASS native Opus 1.6.1 codec tests\n");
  return 0;
}
