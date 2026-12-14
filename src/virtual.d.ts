declare module 'virtual:workers' { export const ANALYSIS_WORKER_SRC: string; export const LIVE_WORKER_SRC: string; }

// React ships without type definitions here (no @types/react), so JSX falls back to this global namespace; this lets
// components accept React's `key` prop when rendered in lists.
declare namespace JSX { interface IntrinsicAttributes { key?: string | number | null } }
