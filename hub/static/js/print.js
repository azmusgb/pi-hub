// Print: send a file to the HP DeskJet from any device, watch the queue, check the ink. A7 P1: the printer is the
// faceplate (its state, ink and Scan); printing a file and the queue are sections.
import { api, empty, h, post, toast } from "./core.js";
import { faceplate, faceplateLoading, fillNeedsHere, lampRows, needsHere, section } from "./page-parts.js";
import { toolUrl } from "./sections.js";

export const every = 10;

export function mount(state) {
  const file = h("input", { type: "file", id: "print-file", "aria-label": "Choose a file to print", "aria-describedby": "print-chosen", accept: ".pdf,.jpg,.jpeg,.png,.txt,application/pdf,image/jpeg,image/png,text/plain", required: true });
  const copies = h("input", { type: "number", id: "print-copies", min: 1, max: 20, value: 1, inputmode: "numeric" });
  const mono = h("input", { type: "checkbox", id: "print-mono" });
  const chosen = h("p", { class: "meta", id: "print-chosen" }, "PDF, photo (JPG or PNG) or text file, up to 25 MB.");
  const button = h("button", { type: "submit", class: "primary", disabled: true, "aria-describedby": "print-help" }, "Print");
  state.ready = false;
  state.sending = false;
  state.help = "Checking the printer…";
  const help = h("p", { id: "print-help", class: "meta", role: "status" }, state.help);
  // The help is a status: it is written only when its words change, so a refresh doesn't announce the same line again.
  state.updateButton = () => {
    const f = file.files?.[0];
    const valid = f && f.size > 0 && f.size <= 25 * 1024 * 1024 && /\.(pdf|jpe?g|png|txt)$/i.test(f.name);
    button.disabled = state.sending || !state.ready || !valid;
    const says = !state.ready ? state.help
      : !f ? "Choose a PDF, photo or text file to enable Print."
        : !valid ? "Choose a non-empty PDF, JPG, PNG or text file up to 25 MB."
          : state.sending ? "Sending your file…" : "Ready to print your selected file.";
    if (help.textContent !== says) help.textContent = says;
  };
  file.addEventListener("change", () => {
    const f = file.files?.[0];
    chosen.textContent = f ? `${f.name}, ${(f.size / 1e6).toFixed(1)} MB` : "PDF, photo (JPG or PNG) or text file, up to 25 MB.";
    state.updateButton();
  });
  const form = h("form", { class: "print-form", onsubmit: async (e) => {
    e.preventDefault();
    const f = file.files?.[0];
    if (button.disabled) return;
    if (!f) { toast("Choose a file to print first.", "warn"); return; }
    state.sending = true;
    state.updateButton();
    button.textContent = "Sending…";
    try {
      const q = new URLSearchParams({ filename: f.name, copies: copies.value || 1, mono: mono.checked });
      const r = await api(`/api/print?${q}`, { method: "POST", body: f, headers: { "Content-Type": "application/octet-stream" } });
      toast(`Sent ${r.title} to the printer${r.copies > 1 ? `, ${r.copies} copies` : ""}.`);
      form.reset();
      chosen.textContent = "PDF, photo (JPG or PNG) or text file, up to 25 MB.";
      await load(state);
    } catch (err) {
      toast(err.message, "bad");
    } finally {
      state.sending = false;
      state.updateButton();
      button.textContent = "Print";
    }
  } },
  h("label", { class: "drop", for: "print-file" },
    h("span", { class: "drop-title" }, "Choose a file"), chosen, file),
  h("div", { class: "print-options" },
    h("label", { for: "print-copies" }, "Copies", copies),
    h("label", { class: "check", for: "print-mono" }, mono, "Black and white")),
  help, button);
  // On a computer, a file can also be dragged onto the drop area.
  const drop = form.querySelector(".drop");
  for (const ev of ["dragenter", "dragover"]) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); });
  for (const ev of ["dragleave", "drop"]) drop.addEventListener(ev, () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    if (!e.dataTransfer?.files?.length) return;
    file.files = e.dataTransfer.files;
    file.dispatchEvent(new Event("change"));
  });
  if (matchMedia("(hover: hover)").matches) drop.querySelector(".drop-title").textContent = "Choose a file, or drop one here";
  state.printer = h("div", {}, faceplateLoading("HP DeskJet 4200"));
  state.needs = needsHere();
  state.status = h("div");
  state.queue = h("details", { class: "ui-section print-queue" }, h("summary", {}, h("h2", {}, "Print queue and recent jobs")), state.status);
  state.root.append(state.printer, state.needs, section("Print something", form), state.queue);
}

// A waiting job can be cancelled; a printed one only says so. Waiting is neutral work, not a warning (DESIGN.md).
function job(j, cancellable, state) {
  return { title: `Job ${j.number}`, detail: j.when, ...(cancellable ? { value: "Waiting" } : { tone: "ok", word: "Printed" }),
    action: cancellable ? h("button", { type: "button", class: "ui-btn", onclick: async () => {
      try { await post(`/api/print/${encodeURIComponent(j.id)}/cancel`); toast(`Cancelled job ${j.number}.`); load(state); }
      catch (e) { toast(e.message, "bad"); }
    } }, "Cancel") : null };
}

const INK_NAME = { "Colour": "Tri-color", "Color": "Tri-color", "Black": "Black" };

const SOURCE = "The printer";
const UNREAD = "Couldn't read the printer just now. This page tries again in a few seconds.";

// What one answer from /api/print says about the printer, read once: the faceplate's lamp, the Sources line and the
// form's help all come from here, so they can't disagree. No answer, or one with no state, is unknown: never ready,
// never broken, and no advice about a printer nothing is known about. Paused is lpstat's "disabled": the hub's print
// queue, not the DeskJet, so the plate says that (`caption`) and nothing is told to be switched on.
export function printerReading(d) {
  const st = typeof d?.printer?.state === "string" ? d.printer.state.trim() : "";
  if (!st) return { state: "", ready: false, lamp: ["unknown", "Unknown"], source: { name: SOURCE, tone: "unknown", word: "couldn't check" },
    help: "Print is off until the printer can be read." };
  if (st === "Ready" || st === "Printing") return { state: st, ready: true, lamp: ["ok", st, st === "Printing"], source: { name: SOURCE, tone: "ok" }, help: "" };
  const paused = st === "Paused";
  return { state: st, ready: false, lamp: ["bad", st], source: { name: SOURCE, tone: "bad", word: st.toLowerCase() },
    caption: paused ? "The hub's print queue is paused. Print is off until the queue is resumed." : null,
    help: paused ? "Print is off while the print queue is paused."
      : "Printer unavailable. Check that the HP DeskJet is on and connected to your home network." };
}

// The faceplate from /api/print, pure so it is tested without a page.
export function printerPlate(d) {
  const scan = h("a", { class: "ui-btn", href: toolUrl("scan"), target: "_blank", rel: "noopener" }, "Scan a document ↗");
  const reading = printerReading(d);
  if (!reading.state) return faceplate({ name: "HP DeskJet 4200", lamp: reading.lamp, readout: "—", caption: UNREAD, actions: [scan] });
  const ink = Array.isArray(d.ink) ? d.ink : [];
  const waiting = d.jobs?.waiting?.length || 0;
  // With no printer found the job list fails the same way and comes back empty: not a count of 0. Listed jobs are real.
  const counted = reading.state !== "Not found" || waiting > 0;
  const meters = ink.length ? h("div", { class: "ink" }, ink.map((i) => h("div", { class: "ink-row" },
    h("span", {}, INK_NAME[i.name] || i.name),
    h("span", { class: "ink-bar", role: "meter", "aria-label": `${INK_NAME[i.name] || i.name} ink`, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": i.level },
      h("i", { style: `width:${i.level}%`, dataset: { tone: i.level < 15 ? "bad" : i.level < 30 ? "warn" : "ok", ink: String(i.name).toLowerCase() } })),
    h("span", { class: "ink-pct" }, `${i.level}%`)))) : null;
  return faceplate({
    name: "HP DeskJet 4200",
    lamp: reading.lamp,
    ...(counted ? { readout: String(waiting), unit: "waiting to print", size: "md" } : { readout: "—" }),
    caption: reading.caption ? reading.caption
      : ink.some((i) => i.level < 15) ? "Ink is low. Order a cartridge soon."
      : ink.length ? null : "Ink levels show once the printer answers.",
    extra: [meters],
    actions: [scan],
  });
}

function setReading(state, reading) {
  state.ready = reading.ready;
  state.help = reading.help;
  state.sources = [reading.source];
  state.updateButton();
}

export async function load(state) {
  const [d] = await Promise.all([api("/api/print"), fillNeedsHere(state.needs, "/print")]);
  // Everything that can throw on a malformed answer is built first: the form calls load() itself after a send or a
  // cancel, where failed() doesn't run, so an answer lands whole or changes nothing.
  const reading = printerReading(d);
  const plate = printerPlate(d);
  const rows = [
    d.jobs.waiting.length ? lampRows(d.jobs.waiting.map((j) => job(j, true, state))) : empty("Nothing waiting to print."),
    ...(d.jobs.done.length ? [h("h3", { class: "sub" }, "Recently printed"), lampRows(d.jobs.done.map((j) => job(j, false, state)))] : []),
  ].filter(Boolean);
  const waiting = d.jobs.waiting.length > 0;
  if (!state.hadWaiting && waiting) state.queue.open = true;
  state.hadWaiting = waiting;
  setReading(state, reading);
  state.printer.replaceChildren(plate);
  state.status.replaceChildren(...rows);
}

// The hub didn't answer, so nothing is known about the printer: unknown, not broken.
export function failed(state) {
  setReading(state, printerReading(null));
  state.printer.replaceChildren(printerPlate(null));
}
