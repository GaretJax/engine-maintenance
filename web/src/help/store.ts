import { create } from "zustand";

interface HelpState {
  /** Open topic id, "index" for the topic list, or null when closed. */
  topic: string | null;
  history: string[];
  open: (id: string) => void;
  back: () => void;
  close: () => void;
}

export const useHelp = create<HelpState>((set, get) => ({
  topic: null,
  history: [],
  open: (id) => {
    const { topic, history } = get();
    if (topic === id) return;
    set({ topic: id, history: topic ? [...history, topic].slice(-20) : [] });
  },
  back: () => {
    const { history } = get();
    if (!history.length) return;
    set({ topic: history[history.length - 1], history: history.slice(0, -1) });
  },
  close: () => set({ topic: null, history: [] }),
}));
