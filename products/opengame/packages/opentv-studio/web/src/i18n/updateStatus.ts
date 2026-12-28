const updateStatusText = {
  'zh-CN': {
    download: '正在下载更新', network: '无法连接更新服务。请检查网络或代理设置后重试。',
    disk: '无法写入更新。请检查磁盘空间和文件夹权限。', signature: '更新签名验证失败，请重新检查更新。',
    checksum: '更新文件不完整，请重新下载。', other: '更新失败，请重试或导出诊断包。',
  },
  'en-US': {
    download: 'Downloading update', network: 'Check your network or proxy settings and try again.',
    disk: 'Check available space and folder permissions.', signature: 'Signature verification failed. Check for updates again.',
    checksum: 'The update file is damaged. Download it again.', other: 'Update failed. Retry or export diagnostics.',
  },
  'ja-JP': {
    download: 'アップデートをダウンロード中', network: 'ネットワークまたはプロキシ設定を確認し、もう一度お試しください。',
    disk: '空き容量とフォルダの権限を確認してください。', signature: '署名の検証に失敗しました。更新を再確認してください。',
    checksum: 'ファイルが破損しています。再ダウンロードしてください。', other: '更新に失敗しました。再試行するか診断をエクスポートしてください。',
  },
  'ko-KR': {
    download: '업데이트 다운로드 중', network: '네트워크 또는 프록시 설정을 확인하고 다시 시도하세요.',
    disk: '저장 공간과 폴더 권한을 확인하세요.', signature: '서명 확인에 실패했습니다. 업데이트를 다시 확인하세요.',
    checksum: '업데이트 파일이 손상되었습니다. 다시 다운로드하세요.', other: '업데이트에 실패했습니다. 다시 시도하거나 진단 정보를 내보내세요.',
  },
};

export function updateStatusFor(locale: string) {
  return updateStatusText[locale as keyof typeof updateStatusText] ?? updateStatusText['en-US'];
}
