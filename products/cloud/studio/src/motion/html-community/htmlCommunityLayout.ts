import { createContext, useContext } from 'react';

// The same layout follows the page into portaled detail and upload dialogs.
export const HtmlCommunityLayout = createContext<'standalone' | 'workspace'>('standalone');

export function useHtmlCommunityLayout() {
  return useContext(HtmlCommunityLayout);
}
