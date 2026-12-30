// GameHome already owns a live Lexical editor. The lazy workspace must attach
// its commands to that editor immediately, including a queued send or upload.
export { ConversationPromptEditor as DeferredPromptEditor } from "../../../../../studio/src/super-agent/ConversationPromptEditor";
