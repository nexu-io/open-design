import type { NodeValidationReasonCode } from '@shared/node-validation';

export function runInputTarget(code?: NodeValidationReasonCode) {
  switch (code) {
    case 'text_missing_input':
    case 'script_missing_input':
    case 'director_missing_input':
    case 'image_t2i_missing_prompt':
    case 'video_t2v_missing_prompt':
    case 'audio_tts_missing_text':
    case 'audio_sfx_missing_prompt':
    case 'audio_bgm_missing_prompt':
      return 'prompt';
    case 'video_i2v_missing_first_frame':
    case 'video_flf_missing_frames':
    case 'video_flf_missing_first_frame':
      return 'first_frame';
    case 'video_flf_missing_last_frame':
      return 'end_frame';
    case 'video_frame_reference_conflict':
      return 'reference';
  }
}
