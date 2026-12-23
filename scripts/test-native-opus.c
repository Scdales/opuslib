#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "opus.h"

#define CHECK(cond)                                                            \
  do {                                                                         \
    if (!(cond)) {                                                             \
      fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond);          \
      exit(1);                                                                 \
    }                                                                          \
  } while (0)

typedef struct {
  unsigned char *data;
  int length;
} Packet;

typedef struct {
  Packet *items;
  size_t count;
  size_t capacity;
} PacketList;

static void packet_list_push(PacketList *list, const unsigned char *data, int len) {
  if (list->count == list->capacity) {
    size_t next_cap = list->capacity == 0 ? 64 : list->capacity * 2;
    Packet *next = (Packet *)realloc(list->items, next_cap * sizeof(Packet));
    CHECK(next != NULL);
    list->items = next;
    list->capacity = next_cap;
  }
  unsigned char *copy = (unsigned char *)malloc((size_t)len);
  CHECK(copy != NULL);
  memcpy(copy, data, (size_t)len);
  list->items[list->count].data = copy;
  list->items[list->count].length = len;
  list->count += 1;
}

static void packet_list_free(PacketList *list) {
  for (size_t i = 0; i < list->count; i++) {
    free(list->items[i].data);
  }
  free(list->items);
  list->items = NULL;
  list->count = 0;
  list->capacity = 0;
}

typedef struct {
  OpusEncoder *enc;
  int samples_per_frame;
  opus_int16 *pending;
  size_t pending_len;
  size_t pending_cap;
  int closed;
} StatefulEncoder;

static void stateful_init(StatefulEncoder *s, int sample_rate, double frame_ms, int bitrate) {
  int err = 0;
  memset(s, 0, sizeof(*s));
  s->samples_per_frame = (int)(sample_rate * frame_ms / 1000.0 + 0.5);
  s->enc = opus_encoder_create(sample_rate, 1, OPUS_APPLICATION_VOIP, &err);
  CHECK(err == OPUS_OK && s->enc != NULL);
  CHECK(opus_encoder_ctl(s->enc, OPUS_SET_BITRATE(bitrate)) == OPUS_OK);
  CHECK(opus_encoder_ctl(s->enc, OPUS_SET_VBR(1)) == OPUS_OK);
  CHECK(opus_encoder_ctl(s->enc, OPUS_SET_COMPLEXITY(10)) == OPUS_OK);
  CHECK(opus_encoder_ctl(s->enc, OPUS_SET_INBAND_FEC(0)) == OPUS_OK);
  CHECK(opus_encoder_ctl(s->enc, OPUS_SET_DTX(0)) == OPUS_OK);
}

static void stateful_encode(
  StatefulEncoder *s,
  const opus_int16 *pcm,
  size_t count,
  PacketList *out
) {
  CHECK(!s->closed);
  if (count == 0) {
    return;
  }
  if (s->pending_len + count > s->pending_cap) {
    size_t next_cap = s->pending_cap == 0 ? 1024 : s->pending_cap * 2;
    while (next_cap < s->pending_len + count) {
      next_cap *= 2;
    }
    opus_int16 *next = (opus_int16 *)realloc(s->pending, next_cap * sizeof(opus_int16));
    CHECK(next != NULL);
    s->pending = next;
    s->pending_cap = next_cap;
  }
  memcpy(s->pending + s->pending_len, pcm, count * sizeof(opus_int16));
  s->pending_len += count;

  size_t offset = 0;
  unsigned char packet[4000];
  while (s->pending_len - offset >= (size_t)s->samples_per_frame) {
    int nbytes = opus_encode(
      s->enc,
      s->pending + offset,
      s->samples_per_frame,
      packet,
      (opus_int32)sizeof(packet)
    );
    CHECK(nbytes > 0);
    packet_list_push(out, packet, nbytes);
    offset += (size_t)s->samples_per_frame;
  }

  if (offset > 0) {
    size_t remaining = s->pending_len - offset;
    if (remaining > 0) {
      memmove(s->pending, s->pending + offset, remaining * sizeof(opus_int16));
    }
    s->pending_len = remaining;
  }
}

static void stateful_finish(StatefulEncoder *s, PacketList *out) {
  CHECK(!s->closed);
  if (s->pending_len > 0) {
    opus_int16 *padded = (opus_int16 *)calloc((size_t)s->samples_per_frame, sizeof(opus_int16));
    CHECK(padded != NULL);
    memcpy(padded, s->pending, s->pending_len * sizeof(opus_int16));
    unsigned char packet[4000];
    int nbytes = opus_encode(
      s->enc,
      padded,
      s->samples_per_frame,
      packet,
      (opus_int32)sizeof(packet)
    );
    free(padded);
    CHECK(nbytes > 0);
    packet_list_push(out, packet, nbytes);
  }
  opus_encoder_destroy(s->enc);
  s->enc = NULL;
  free(s->pending);
  s->pending = NULL;
  s->pending_len = 0;
  s->pending_cap = 0;
  s->closed = 1;
}

static void stateful_cancel(StatefulEncoder *s) {
  if (s->closed) {
    return;
  }
  if (s->enc != NULL) {
    opus_encoder_destroy(s->enc);
    s->enc = NULL;
  }
  free(s->pending);
  s->pending = NULL;
  s->pending_len = 0;
  s->pending_cap = 0;
  s->closed = 1;
}

static void generate_speech_fixture(opus_int16 *out, size_t sample_count, int sample_rate) {
  const double two_pi = 6.283185307179586;
  for (size_t i = 0; i < sample_count; i++) {
    double t = (double)i / (double)sample_rate;
    double syllable = 0.5 * (1.0 + sin(two_pi * 3.2 * t));
    double pitch = 135.0 + 35.0 * sin(two_pi * 1.4 * t);
    double voiced = 0.55 * sin(two_pi * pitch * t)
      + 0.30 * sin(two_pi * (pitch * 2.0) * t)
      + 0.15 * sin(two_pi * (pitch * 3.0) * t);
    double env = (i % 4800 < 3600) ? (0.25 + 0.75 * syllable) : 0.05;
    double sample = 14000.0 * env * voiced;
    if (sample > 32767.0) sample = 32767.0;
    if (sample < -32768.0) sample = -32768.0;
    out[i] = (opus_int16)sample;
  }
}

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

static void assert_packet_lists_equal(const PacketList *a, const PacketList *b) {
  CHECK(a->count == b->count);
  for (size_t i = 0; i < a->count; i++) {
    CHECK(a->items[i].length == b->items[i].length);
    CHECK(memcmp(a->items[i].data, b->items[i].data, (size_t)a->items[i].length) == 0);
  }
}

static void test_stateful_chunking_invariance(void) {
  const int sample_rate = 16000;
  const double frame_ms = 20.0;
  const int bitrate = 24000;
  const int frame_size = 320;
  const size_t total_samples = 57 * 320 + 277;

  opus_int16 *fixture = (opus_int16 *)malloc(total_samples * sizeof(opus_int16));
  CHECK(fixture != NULL);
  generate_speech_fixture(fixture, total_samples, sample_rate);

  PacketList single_out = {0};
  StatefulEncoder single_enc;
  stateful_init(&single_enc, sample_rate, frame_ms, bitrate);
  stateful_encode(&single_enc, fixture, total_samples, &single_out);
  CHECK(single_out.count == 57);
  stateful_finish(&single_enc, &single_out);
  CHECK(single_out.count == 58);

  PacketList irregular_out = {0};
  StatefulEncoder irregular_enc;
  stateful_init(&irregular_enc, sample_rate, frame_ms, bitrate);
  const size_t chunk_sizes[] = {0, 13, 257, 1, 500, 319, 0, 7, 1024, 63, 411, 2};
  size_t pos = 0;
  size_t step = 0;
  while (pos < total_samples) {
    size_t want = chunk_sizes[step % (sizeof(chunk_sizes) / sizeof(chunk_sizes[0]))];
    if (want > total_samples - pos) {
      want = total_samples - pos;
    }
    stateful_encode(&irregular_enc, fixture + pos, want, &irregular_out);
    pos += want;
    step += 1;
  }
  CHECK(irregular_out.count == 57);
  stateful_finish(&irregular_enc, &irregular_out);
  CHECK(irregular_out.count == 58);

  PacketList per_sample_out = {0};
  StatefulEncoder per_sample_enc;
  stateful_init(&per_sample_enc, sample_rate, frame_ms, bitrate);
  for (size_t i = 0; i < total_samples; i++) {
    stateful_encode(&per_sample_enc, fixture + i, 1, &per_sample_out);
  }
  CHECK(per_sample_out.count == 57);
  stateful_finish(&per_sample_enc, &per_sample_out);
  CHECK(per_sample_out.count == 58);

  assert_packet_lists_equal(&single_out, &irregular_out);
  assert_packet_lists_equal(&single_out, &per_sample_out);

  int err = 0;
  OpusDecoder *dec = opus_decoder_create(sample_rate, 1, &err);
  CHECK(err == OPUS_OK && dec != NULL);
  opus_int16 *decoded = (opus_int16 *)calloc(single_out.count * (size_t)frame_size, sizeof(opus_int16));
  CHECK(decoded != NULL);

  size_t decoded_total = 0;
  double energy = 0.0;
  for (size_t i = 0; i < single_out.count; i++) {
    int nsamples = opus_decode(
      dec,
      single_out.items[i].data,
      single_out.items[i].length,
      decoded + decoded_total,
      frame_size,
      0
    );
    CHECK(nsamples == frame_size);
    for (int j = 0; j < nsamples; j++) {
      double s = (double)decoded[decoded_total + (size_t)j] / 32768.0;
      energy += s * s;
    }
    decoded_total += (size_t)nsamples;
  }
  CHECK(decoded_total == 58 * 320);
  double rms = sqrt(energy / (double)decoded_total);
  CHECK(rms > 0.05);

  free(decoded);
  opus_decoder_destroy(dec);
  packet_list_free(&single_out);
  packet_list_free(&irregular_out);
  packet_list_free(&per_sample_out);
  free(fixture);
}

static void test_stateful_edge_cases(void) {
  PacketList empty_out = {0};
  StatefulEncoder empty_enc;
  stateful_init(&empty_enc, 16000, 20.0, 24000);
  stateful_encode(&empty_enc, NULL, 0, &empty_out);
  stateful_finish(&empty_enc, &empty_out);
  CHECK(empty_out.count == 0);
  packet_list_free(&empty_out);

  opus_int16 exact_pcm[320 * 5];
  generate_speech_fixture(exact_pcm, 320 * 5, 16000);
  PacketList exact_out = {0};
  StatefulEncoder exact_enc;
  stateful_init(&exact_enc, 16000, 20.0, 24000);
  stateful_encode(&exact_enc, exact_pcm, 320 * 5, &exact_out);
  CHECK(exact_out.count == 5);
  stateful_finish(&exact_enc, &exact_out);
  CHECK(exact_out.count == 5);
  packet_list_free(&exact_out);

  opus_int16 partial_only[17];
  generate_speech_fixture(partial_only, 17, 16000);
  PacketList partial_out = {0};
  StatefulEncoder partial_enc;
  stateful_init(&partial_enc, 16000, 20.0, 24000);
  stateful_encode(&partial_enc, partial_only, 17, &partial_out);
  CHECK(partial_out.count == 0);
  stateful_finish(&partial_enc, &partial_out);
  CHECK(partial_out.count == 1);
  int err = 0;
  OpusDecoder *dec = opus_decoder_create(16000, 1, &err);
  CHECK(err == OPUS_OK && dec != NULL);
  opus_int16 decoded[320];
  CHECK(opus_decode(dec, partial_out.items[0].data, partial_out.items[0].length, decoded, 320, 0) == 320);
  opus_decoder_destroy(dec);
  packet_list_free(&partial_out);

  PacketList cancelled_out = {0};
  StatefulEncoder cancel_enc;
  stateful_init(&cancel_enc, 16000, 20.0, 24000);
  stateful_encode(&cancel_enc, exact_pcm, 400, &cancelled_out);
  CHECK(cancelled_out.count == 1);
  stateful_cancel(&cancel_enc);
  stateful_cancel(&cancel_enc);
  CHECK(cancelled_out.count == 1);
  packet_list_free(&cancelled_out);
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

  test_stateful_chunking_invariance();
  test_stateful_edge_cases();
  test_invalid_inputs();
  printf("PASS native Opus 1.6.1 codec tests\n");
  return 0;
}
