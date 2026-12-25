const words = (el: Element) => el.getAttribute("aria-describedby")?.split(/\s+/).filter(Boolean) ?? [];
const put = (el: Element, ids: string[]) =>
  ids.length ? el.setAttribute("aria-describedby", ids.join(" ")) : el.removeAttribute("aria-describedby");

/** What's in `id` describes this element too, first, until the returned function runs. Others' words stay theirs. */
export function describe(el: Element, id: string): () => void {
  put(el, [id, ...words(el)]);
  return () =>
    put(
      el,
      words(el).filter((other) => other !== id),
    );
}
