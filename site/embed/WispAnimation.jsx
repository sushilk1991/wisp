import { useEffect, useRef, useState } from "react";
import { load } from "./dist/wisp.player.min.js";

// A Wisp animation as a React component. It loads once
// per `src` and pushes every change in `inputs` into the
// running animation.
export function WispAnimation(props) {
  const { src, inputs = {}, onEvent, style } = props;
  const canvas = useRef(null);
  const [player, setPlayer] = useState(null);

  useEffect(() => {
    let p = null, gone = false;
    const opts = { pointer: "canvas" };
    load(src, canvas.current, opts).then((loaded) => {
      if (gone) loaded.destroy();
      else setPlayer((p = loaded));
    });
    return () => {
      gone = true;
      p?.destroy();
      setPlayer(null);
    };
  }, [src]);

  useEffect(() => {
    for (const [name, value] of Object.entries(inputs)) {
      player?.set(name, value);
    }
  }, [player, inputs]);

  useEffect(() => {
    if (!player || !onEvent) return;
    return player.on("event", onEvent);
  }, [player, onEvent]);

  const size = { width: "100%", ...style };
  return <canvas ref={canvas} style={size} />;
}

// Using it: the switch follows your app's state.
export function LampSwitch() {
  const [on, setOn] = useState(false);
  return (
    <div>
      <WispAnimation
        src="./examples/hello/toggle.wisp.json"
        inputs={{ on }}
        style={{ aspectRatio: "300 / 180" }}
      />
      <button onClick={() => setOn(!on)}>
        {on ? "Turn it off" : "Turn it on"}
      </button>
    </div>
  );
}
