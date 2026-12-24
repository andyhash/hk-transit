import type { ComponentChildren } from 'preact';

const Icon = ({ children }: { children: ComponentChildren }) => (
  <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {children}
  </svg>
);
export const Walk = () => <Icon><circle cx="13" cy="4" r="1.6" /><path d="M9 21l3-6 3 2.5V21M12 15l1-6-4 2-1.5 3M13 9l2.5 3H19" /></Icon>;
export const Locate = () => <Icon><circle cx="12" cy="12" r="6.5" /><circle cx="12" cy="12" r="1.5" fill="currentColor" /><path d="M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22" /></Icon>;
export const Pin = () => <Icon><path d="M12 21.5s7-6.2 7-11.5a7 7 0 10-14 0c0 5.3 7 11.5 7 11.5z" /><circle cx="12" cy="10" r="2.5" /></Icon>;
export const Station = () => <Icon><rect x="5" y="3.5" width="14" height="13" rx="3" /><path d="M5 10.5h14M8.5 20.5l1.5-4M15.5 20.5l-1.5-4" /></Icon>;
export const Home = () => <Icon><path d="M4 11.5L12 4.5l8 7M6 10v9.5h12V10M10 19.5v-5h4v5" /></Icon>;
export const Work = () => <Icon><rect x="4" y="8" width="16" height="11.5" rx="2" /><path d="M9 8V5.5h6V8M4 13h16" /></Icon>;
export const Guide = () => <Icon><path d="M20 4L4 11l7 2 2 7z" /></Icon>;
export const Add = () => <Icon><path d="M12 5.5v13M5.5 12h13" /></Icon>;
export const Edit = () => <Icon><path d="M5 19l1-4L16 5l3 3L9 18z M14 7l3 3" /></Icon>;
export const Back = () => <Icon><path d="M15 5l-7 7 7 7" /></Icon>;
export const Next = () => <Icon><path d="M9 5l7 7-7 7" /></Icon>;
export const Close = () => <Icon><path d="M6 6l12 12M18 6L6 18" /></Icon>;
export const Refresh = () => <Icon><path d="M20 11.5A8 8 0 006.3 6.3L4 8.5M4 4v4.5h4.5M4 12.5a8 8 0 0013.7 5.2L20 15.5M20 20v-4.5h-4.5" /></Icon>;
export const Wait = () => <Icon><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3 2" /></Icon>;
