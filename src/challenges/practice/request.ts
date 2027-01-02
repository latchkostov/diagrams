// How the canvas asks for a practice without loading any of it (src/interop/useInterop.tsx listens).

export const PRACTISE_REQUEST = "diagrams:practise";
export const requestPractise = () => window.dispatchEvent(new Event(PRACTISE_REQUEST));
