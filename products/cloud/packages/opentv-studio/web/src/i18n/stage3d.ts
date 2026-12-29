export const zhStageActors = {
  actor: '角色',
  figure: '人偶',
  hint: '添加 1.7m 比例人偶，用于空间尺度或过肩构图参考',
  added: '已添加 1.7m 比例人偶，可在「3D 导演台」中调整或移除',
  limit: (count: number) => `最多支持 ${count} 名站位角色`,
};

export const enStageActors = {
  actor: 'Actor',
  figure: 'Figure',
  hint: 'Add a 1.7m scale figure for framing or scale reference',
  added: 'Added a 1.7m scale figure. Adjust or remove it in the 3D Director Desk.',
  limit: (count: number) => `Maximum ${count} blocking actors`,
};

export const jaStageActors = {
  actor: 'キャラクター',
  figure: '人形',
  hint: 'スケールや肩越しの構図の参考に身長 1.7m の人形を追加',
  added: '身長 1.7m の人形を追加しました。3D Director Desk で調整・削除できます。',
  limit: (count: number) => `配置できるキャラクターは最大 ${count} 人です`,
};

export const koStageActors = {
  actor: '캐릭터',
  figure: '인형',
  hint: '크기나 어깨너머 구도를 확인할 수 있는 1.7m 인형 추가',
  added: '1.7m 인형을 추가했습니다. 3D Director Desk에서 조정하거나 삭제할 수 있습니다.',
  limit: (count: number) => `캐릭터는 최대 ${count}명까지 배치할 수 있습니다`,
};

export const zhStageRecording = {
  cameraRecorded: '已录制 3D 运镜白模并自动连线「AI 白模视频重绘 (HappyWan V2V)」，可再连风格参考图或直接点击生成',
  cameraRecordingFailed: '录制 3D 运镜白模失败',
  cameraTranscodeFailed: '已保存原始运镜视频，但 MP4 转码失败。AI 视频重绘可能无法使用此视频。',
} as const;

export const enStageRecording = {
  cameraRecorded: 'Recorded 3D blocking move and auto-wired AI V2V Restyle (HappyWan) node — click Generate to restyle',
  cameraRecordingFailed: 'Failed to record 3D camera move',
  cameraTranscodeFailed: 'Saved the original recording. MP4 conversion failed, so AI restyling may not accept this video.',
} as const;
