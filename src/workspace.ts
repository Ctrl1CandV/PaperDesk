// Defined by Vite for this checkout. This is a storage namespace, not a credential.
declare const __PAPERDESK_WORKSPACE_ID__: string;
export const workspaceId = __PAPERDESK_WORKSPACE_ID__;
export const storageKey = (key: string) => `paperdesk-product:${workspaceId}:${key}`;
