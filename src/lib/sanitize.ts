/**
 * Sanitize upstream HTML (order/proceeding text) before rendering it with
 * dangerouslySetInnerHTML. The data comes from a government API through our
 * own proxy, but stripping active content is cheap insurance.
 */
export function sanitizeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");

  const REMOVE_TAGS = "script,iframe,object,embed,link,meta,base,form,input,button,style";
  doc.body.querySelectorAll(REMOVE_TAGS).forEach((el) => el.remove());

  doc.body.querySelectorAll("*").forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const value = attr.value.replace(/\s+/g, "").toLowerCase();
      if (name.startsWith("on")) {
        el.removeAttribute(attr.name);
      } else if (
        (name === "href" || name === "src" || name === "xlink:href") &&
        value.startsWith("javascript:")
      ) {
        el.removeAttribute(attr.name);
      }
    }
  });

  return doc.body.innerHTML;
}