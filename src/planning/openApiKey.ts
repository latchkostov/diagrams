import type { HttpMethod } from "../model/requestRouting";

// The matcher treats each parameter as one nonempty segment, regardless of its name.
export const keyFor = (method: HttpMethod, path: string) => `${method} ${path.replace(/\{[^}]+\}/gu, "{}")}`;
