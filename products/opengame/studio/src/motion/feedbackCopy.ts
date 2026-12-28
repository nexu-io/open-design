import type { Locale } from '../i18n/manifest';
import { translate } from '../i18n/messages';

export type FeedbackSourceId =
  | 'x'
  | 'wechat_article'
  | 'xiaohongshu'
  | 'bilibili'
  | 'douyin'
  | 'youtube'
  | 'tiktok'
  | 'instagram'
  | 'github'
  | 'ai_assistant'
  | 'search'
  | 'friend'
  | 'other';

const domestic = ['x', 'wechat_article', 'xiaohongshu', 'bilibili', 'douyin', 'youtube', 'github', 'friend', 'other'] as const;
const globalChannels = ['x', 'youtube', 'tiktok', 'instagram', 'github', 'ai_assistant', 'friend', 'other'] as const;

export function getFeedbackCopy(locale: Locale) {
  const labels = {
    x: 'X / Twitter',
    youtube: 'YouTube',
    tiktok: 'TikTok',
    instagram: 'Instagram',
    github: 'GitHub',
    ai_assistant: 'Google / AI',
    friend: translate(locale, "Friend", {}, 'Studio feedback friend'),
    other: translate(locale, "Other", {}, 'Studio feedback other'),
    wechat_article: translate(locale, "WeChat official account", {}, 'Studio feedback wechat_article'),
    xiaohongshu: translate(locale, "Xiaohongshu", {}, 'Studio feedback xiaohongshu'),
    bilibili: translate(locale, "Bilibili", {}, 'Studio feedback bilibili'),
    douyin: translate(locale, "Douyin", {}, 'Studio feedback douyin'),
  };
  const channels = locale === 'zh-CN' ? domestic : globalChannels;
  return {
    triggerLabel: translate(locale, "Share feedback", {}, 'Studio feedback triggerLabel'),
    pillLabel: translate(locale, "Feedback", {}, 'Studio feedback pillLabel'),
    title: translate(locale, "Share feedback", {}, 'Studio feedback title'),
    closeLabel: translate(locale, "Close", {}, 'Studio feedback closeLabel'),
    messageLabel: translate(locale, "What's on your mind?", {}, 'Studio feedback messageLabel'),
    messagePlaceholder: translate(locale, "Run into a snag or have an idea? Tell us anything\u2026", {}, 'Studio feedback messagePlaceholder'),
    sourceLabel: translate(locale, "How did you find us?", {}, 'Studio feedback sourceLabel'),
    optionalTag: translate(locale, "Optional", {}, 'Studio feedback optionalTag'),
    otherPlaceholder: translate(locale, "Where did you hear about us?", {}, 'Studio feedback otherPlaceholder'),
    contactLabel: translate(locale, "How can we reach you?", {}, 'Studio feedback contactLabel'),
    contactPlaceholder: translate(locale, "Email or Discord so we can reply", {}, 'Studio feedback contactPlaceholder'),
    cancelLabel: translate(locale, "Cancel", {}, 'Studio feedback cancelLabel'),
    submitLabel: translate(locale, "Send feedback", {}, 'Studio feedback submitLabel'),
    submittingLabel: translate(locale, "Sending\u2026", {}, 'Studio feedback submittingLabel'),
    errorFallback: translate(locale, "Couldn't send right now. Please try again.", {}, 'Studio feedback errorFallback'),
    verifyAccount: translate(locale, "Verify your local OpenGame account in the browser before sending.", {}, 'Studio feedback verifyAccount'),
    verifyLabel: translate(locale, "Verify and send", {}, 'Studio feedback verifyLabel'),
    successTitle: translate(locale, "Got it, thank you!", {}, 'Studio feedback successTitle'),
    successBody: translate(locale, "We read every note and appreciate you taking the time.", {}, 'Studio feedback successBody'),
    anotherLabel: translate(locale, "Send another", {}, 'Studio feedback anotherLabel'),
    doneLabel: translate(locale, "Done", {}, 'Studio feedback doneLabel'),
    signInAgain: translate(locale, "Please sign in again in Studio, then retry.", {}, 'Studio feedback signInAgain'),
    sources: channels.map(id => ({ id, label: labels[id] })),
  };
}
