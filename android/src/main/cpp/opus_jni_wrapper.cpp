#include <jni.h>
#include <android/log.h>
#include <opus.h>
#include <cstdio>
#include <cstring>

#define LOG_TAG "OpusJNI"
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

namespace {

bool isSupportedSampleRate(jint sample_rate) {
  return sample_rate == 8000 ||
         sample_rate == 12000 ||
         sample_rate == 16000 ||
         sample_rate == 24000 ||
         sample_rate == 48000;
}

void throwIllegalState(JNIEnv *env, const char *message) {
  jclass cls = env->FindClass("java/lang/IllegalStateException");
  if (cls != nullptr) {
    env->ThrowNew(cls, message);
    env->DeleteLocalRef(cls);
  }
}

}

extern "C" {

JNIEXPORT jlong JNICALL
Java_expo_modules_opuslib_OpusEncoder_nativeCreate(
    JNIEnv *env,
    jobject thiz,
    jint sample_rate,
    jint channels,
    jint bitrate,
    jint dred_duration_ms
) {
  if (channels != 1 ||
      !isSupportedSampleRate(sample_rate) ||
      bitrate < 500 ||
      bitrate > 512000 ||
      dred_duration_ms < 0 ||
      dred_duration_ms > 1000) {
    LOGE("Invalid Opus config: %dHz, %dch, %dbps, dred=%dms", sample_rate, channels, bitrate, dred_duration_ms);
    return 0;
  }

  int error = 0;
  OpusEncoder *encoder = opus_encoder_create(
    sample_rate,
    channels,
    OPUS_APPLICATION_VOIP,
    &error
  );

  if (error != OPUS_OK || !encoder) {
    LOGE("Failed to create Opus encoder: error %d", error);
    return 0;
  }

  if (opus_encoder_ctl(encoder, OPUS_SET_BITRATE(bitrate)) != OPUS_OK) {
    LOGE("Failed to set bitrate %d", bitrate);
    opus_encoder_destroy(encoder);
    return 0;
  }

  opus_encoder_ctl(encoder, OPUS_SET_VBR(1));
  opus_encoder_ctl(encoder, OPUS_SET_COMPLEXITY(10));
  opus_encoder_ctl(encoder, OPUS_SET_INBAND_FEC(0));
  opus_encoder_ctl(encoder, OPUS_SET_DTX(0));

  if (dred_duration_ms > 0) {
    opus_encoder_ctl(encoder, OPUS_SET_DRED_DURATION(dred_duration_ms));
  }

  return reinterpret_cast<jlong>(encoder);
}

JNIEXPORT jbyteArray JNICALL
Java_expo_modules_opuslib_OpusEncoder_nativeEncode(
    JNIEnv *env,
    jobject thiz,
    jlong encoder_ptr,
    jshortArray pcm_data,
    jint frame_size,
    jint channels
) {
  OpusEncoder *encoder = reinterpret_cast<OpusEncoder*>(encoder_ptr);
  if (!encoder || !pcm_data || frame_size <= 0 || channels != 1) {
    throwIllegalState(env, "Invalid Opus encode arguments");
    return nullptr;
  }

  const jsize array_len = env->GetArrayLength(pcm_data);
  if (array_len < frame_size * channels) {
    throwIllegalState(env, "PCM buffer smaller than frame size");
    return nullptr;
  }

  jshort *pcm = env->GetShortArrayElements(pcm_data, nullptr);
  if (!pcm) {
    throwIllegalState(env, "Failed to access PCM buffer");
    return nullptr;
  }

  unsigned char output[4000];
  int encoded_bytes = opus_encode(
    encoder,
    pcm,
    frame_size,
    output,
    sizeof(output)
  );

  env->ReleaseShortArrayElements(pcm_data, pcm, JNI_ABORT);

  if (encoded_bytes < 0) {
    char message[96];
    std::snprintf(message, sizeof(message), "Opus encoding failed (error %d)", encoded_bytes);
    throwIllegalState(env, message);
    return nullptr;
  }

  if (encoded_bytes == 0) {
    return nullptr;
  }

  jbyteArray result = env->NewByteArray(encoded_bytes);
  if (!result) {
    return nullptr;
  }

  env->SetByteArrayRegion(
    result,
    0,
    encoded_bytes,
    reinterpret_cast<jbyte*>(output)
  );

  return result;
}

JNIEXPORT jint JNICALL
Java_expo_modules_opuslib_OpusEncoder_nativeGetLookahead(
    JNIEnv *env,
    jobject thiz,
    jlong encoder_ptr
) {
  OpusEncoder *encoder = reinterpret_cast<OpusEncoder*>(encoder_ptr);
  if (!encoder) {
    return 0;
  }

  opus_int32 lookahead = 0;
  int result = opus_encoder_ctl(encoder, OPUS_GET_LOOKAHEAD(&lookahead));
  if (result != OPUS_OK) {
    return 0;
  }

  return static_cast<jint>(lookahead);
}

JNIEXPORT void JNICALL
Java_expo_modules_opuslib_OpusEncoder_nativeDestroy(
    JNIEnv *env,
    jobject thiz,
    jlong encoder_ptr
) {
  OpusEncoder *encoder = reinterpret_cast<OpusEncoder*>(encoder_ptr);
  if (encoder) {
    opus_encoder_destroy(encoder);
  }
}

}
