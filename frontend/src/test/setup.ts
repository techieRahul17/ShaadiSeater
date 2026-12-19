import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => cleanup());

// findBy and waitFor give up after 1 s by default. Rendering the whole demo wedding
// can take longer than that on a slow machine, which made the suite fail at random.
configure({ asyncUtilTimeout: 5_000 });

// jsdom has no layout or modal dialogs, so give it the parts the pages call.
window.scrollTo = () => {};
Element.prototype.scrollIntoView = () => {};
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
  this.dispatchEvent(new Event("close"));
};
