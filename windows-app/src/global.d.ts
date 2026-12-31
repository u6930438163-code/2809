import type { BastillaDesktopApi } from '../shared/types';

declare global {
  interface Window {
    bastilla: BastillaDesktopApi;
  }
}

export {};
