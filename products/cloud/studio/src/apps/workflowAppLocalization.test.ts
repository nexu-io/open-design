import { describe, expect, it } from 'vitest';
import type { WorkflowAppRunStatus } from '../../../shared/workflow-apps';
import { translate, type Translate } from '../i18n/messages';
import { dramaJobError, dramaMediaLabel, getRunStatusLabel, getRunStepLabel } from './dramaAdHelpers';
import { scriptImportErrorMessage, workflowRequestErrorMessage } from './workflowAppErrors';
import { ScriptImportError, WorkflowAppHttpError } from './workflowAppsClient';

const zh: Translate = (key, values, context) => translate('zh-CN', key, values, context);
const en: Translate = (key, values, context) => translate('en', key, values, context);

describe('workflow run localization', () => {
  it('keeps image previews distinct from audio previews and inflects approval counts', () => {
    const name = zh('Image {n}', { n: 2 });
    expect(zh('Preview {name}', { name }, 'reference image')).toBe('预览图2');
    expect(zh('Scene image')).toBe('固定场景图');
    expect(zh('Review images')).toBe('统一审图');
    expect(en('{count} of your tasks await approval', { count: 1 })).toBe('1 of your tasks awaits approval');
    expect(en('{count} clips', { count: 1 })).toBe('1 clip');
    expect(en('{count} clips', { count: 2 })).toBe('2 clips');
    expect(translate('ru', '{count} clips', { count: 2 })).toBe('2 клипа');
    expect(translate('ru', '{count} clips', { count: 5 })).toBe('5 клипов');
  });

  const labels = {
    queued: ['排队中', 'Queued'],
    running: ['运行中', 'Running'],
    awaiting_confirmation: ['待审三视图', 'Review cast'],
    succeeded: ['已完成', 'Completed'],
    failed: ['失败', 'Failed'],
    cancelled: ['已取消', 'Cancelled'],
  } satisfies Record<WorkflowAppRunStatus, [string, string]>;

  for (const status of Object.keys(labels) as WorkflowAppRunStatus[]) {
    it(`uses the localized ${status} label for badges and unknown steps`, () => {
      const [chinese, english] = labels[status];
      const run = { status, currentStep: 'new_server_step' };
      expect(getRunStatusLabel(status, zh)).toBe(chinese);
      expect(getRunStatusLabel(status, en)).toBe(english);
      expect(getRunStepLabel(run, zh)).toBe(chinese);
      expect(getRunStepLabel(run, en)).toBe(english);
      expect(getRunStepLabel({ status, currentStep: status }, zh)).toBe(status === 'queued' ? '排队等待' : chinese);
    });
  }

  it('keeps detailed steps, media versions and clip numbers', () => {
    expect(getRunStepLabel({ status: 'running', currentStep: 'shots' }, zh)).toBe('生成分镜视频');
    expect(dramaMediaLabel('Turnaround V12', zh)).toBe('三视图 V12');
    expect(dramaMediaLabel('Storyboard', zh)).toBe('分镜脚本');
    expect(dramaJobError('Clip 01: Video generation failed', zh)).toBe('片段 01: 视频生成失败');
    expect(dramaJobError('Clip 01: Video generation failed', en)).toBe('Clip 01: Video generation failed');
    expect(dramaJobError('Turnaround image generation failed', zh)).toBe('三视图生成失败');
    expect(dramaJobError('unmapped vendor failure', zh)).toBe('生成失败');
  });

  it('localizes job diagnostics and model changes even with a clip prefix', () => {
    expect(dramaJobError('cancelled', zh)).toBe('已取消');
    expect(dramaJobError('Clip 02: cancelled', zh)).toBe('片段 02: 已取消');
    expect(dramaJobError('Clip 02: unmapped vendor failure', zh)).toBe('片段 02: 生成失败');
    expect(dramaJobError('Clip 02: Selected video model is unavailable for split retries. No substitute was submitted.', zh))
      .toBe('片段 02: 当前视频模型不可用，请刷新或更换模型。');
    expect(dramaJobError('Script analysis timed out in the LLM queue', zh)).toBe('脚本分析排队超时，尚未提交图片和视频。');
    expect(dramaJobError('The video estimate changed. Review the new clip count and price before generating.', zh))
      .toBe('视频预估已变化，请重新确认片段数量和价格后再生成。');
  });

  it('maps a stale run conflict without displaying the server status enum', () => {
    const conflict = new WorkflowAppHttpError('Run abc is already cancelled', 409, 'VERSION_CONFLICT');
    expect(workflowRequestErrorMessage(conflict, zh)).toBe('任务已变更，请刷新队列查看最新状态。');
  });
});

describe('local script import failures', () => {
  it.each([
    ['too_large', '8 MB'],
    ['expanded_too_large', '32 MB'],
    ['legacy_doc', '另存为 DOCX 或 TXT'],
    ['invalid_docx', '无法解析 DOCX'],
    ['unsupported_compression', '无法解压'],
    ['empty', '可读取的脚本内容'],
  ] as const)('translates %s and preserves the original file name', (code, expected) => {
    const error = new ScriptImportError(code, 'raw diagnostic');
    const name = 'file "{file}".docx';
    const localized = scriptImportErrorMessage(error, name, zh);
    expect(localized).toContain(expected);
    expect(localized).toContain(name);
    expect(localized).not.toContain(error.message);
    expect(scriptImportErrorMessage(error, name, en)).toContain(name);
  });

  it('hides native decoder errors in both languages', () => {
    const error = new TypeError('Invalid compressed data');
    expect(scriptImportErrorMessage(error, 'a.docx', zh)).toBe('无法读取“a.docx”，请检查文件后重试。');
    expect(scriptImportErrorMessage(error, 'a.docx', en)).toBe('Could not read "a.docx". Check the file and try again.');
  });
});
