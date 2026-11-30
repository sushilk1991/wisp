import { load } from "../src/player/index.ts";

const canvas = document.querySelector<HTMLCanvasElement>("#lesson-player")!;
const message = document.querySelector<HTMLElement>("#lesson-load")!;
const feedback = document.querySelector<HTMLElement>("#lesson-status")!;

async function mountLesson(): Promise<void> {
  const root = new URL(document.documentElement.dataset.root ?? "./", location.href);
  const url = new URL("examples/lesson-cast/lesson-cast.wisp.json", root);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Lesson document returned HTTP ${response.status}`);

  const player = await load(await response.text(), canvas, { pointer: "canvas", autoplay: false });
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let restTimer: ReturnType<typeof setTimeout> | undefined;
  const playOnRequest = () => {
    player.play();
    if (reduced) {
      clearTimeout(restTimer);
      restTimer = setTimeout(() => player.pause(), 3500);
    }
  };
  new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) {
      clearTimeout(restTimer);
      player.pause();
    } else if (!reduced) player.play();
  }).observe(canvas);
  canvas.addEventListener("pointerdown", playOnRequest);

  for (const button of document.querySelectorAll<HTMLButtonElement>("button[data-trigger]")) {
    button.addEventListener("click", () => {
      playOnRequest();
      player.fire(button.dataset.trigger!);
    });
    button.disabled = false;
  }
  const announcements: Record<string, string> = {
    tilloSpoke: "Tillo says Hola!",
    marnSpoke: "Marn says Bonjour!",
    fennSpoke: "Fenn says Ciao!",
    answerWrong: "Try again!",
    answerRight: "Oui! You got it.",
  };
  player.on("event", (event) => {
    if (event.type === "event" && announcements[event.name]) feedback.textContent = announcements[event.name];
  });
  message.hidden = true;
  canvas.dataset.ready = "true";
}

mountLesson().catch((error) => {
  console.error(error);
  message.textContent = "The lesson could not load. Reload to try again.";
});
