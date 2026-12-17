import type { CSSProperties, PointerEvent } from "react";
import { useAppData } from "../lib/appdata";
import study from "../assets/architectural-study.jpg";

const editorialCopy = {
  en: {
    title: "A clearer sense of space.",
    intro: "Smart glasses for navigating the built environment, with live assistance and indoor mapping.",
    study: "Architectural study",
    section: "Exploded section",
  },
  hi: {
    title: "आसपास की जगह की बेहतर समझ।",
    intro: "लाइव सहायता और इनडोर मैपिंग के साथ इमारतों में रास्ता खोजने के लिए स्मार्ट चश्मा।",
    study: "वास्तु अध्ययन",
    section: "भवन की अलग-अलग मंज़िलें",
  },
  kn: {
    title: "ಸುತ್ತಲಿನ ಜಾಗದ ಸ್ಪಷ್ಟ ಅರಿವು.",
    intro: "ನೇರ ನೆರವು ಮತ್ತು ಒಳಾಂಗಣ ನಕ್ಷೆಗಳೊಂದಿಗೆ ಕಟ್ಟಡಗಳಲ್ಲಿ ದಾರಿ ಕಂಡುಕೊಳ್ಳಲು ಸ್ಮಾರ್ಟ್ ಕನ್ನಡಕ.",
    study: "ವಾಸ್ತು ಅಧ್ಯಯನ",
    section: "ಕಟ್ಟಡದ ಪ್ರತ್ಯೇಕ ಮಹಡಿಗಳು",
  },
};

const interactivePointer = window.matchMedia(
  "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
);

export function useEditorialCopy() {
  return editorialCopy[useAppData().lang];
}

export function moveLight(event: PointerEvent<HTMLElement>) {
  if (!interactivePointer.matches || event.pointerType !== "mouse") return;
  const target = event.currentTarget;
  const bounds = target.getBoundingClientRect();
  const x = (event.clientX - bounds.left) / bounds.width;
  const y = (event.clientY - bounds.top) / bounds.height;
  target.style.setProperty("--light-x", `${x * 100}%`);
  target.style.setProperty("--light-y", `${y * 100}%`);
  target.style.setProperty("--tilt-x", `${(0.5 - y) * 5}deg`);
  target.style.setProperty("--tilt-y", `${(x - 0.5) * 6}deg`);
  target.style.setProperty("--pull-x", `${(x - 0.5) * 7}px`);
  target.style.setProperty("--pull-y", `${(y - 0.5) * 5}px`);
}

export function ArchitectureStudy() {
  const copy = useEditorialCopy();
  return (
    <figure className="architecture-study" onPointerMove={moveLight}>
      <div className="study-image">
        <img src={study} alt="" width="1122" height="1402" />
      </div>
      <figcaption>{copy.study}</figcaption>
    </figure>
  );
}

const levels = [4, 3, 2, 1];

export function ExplodedSection() {
  return (
    <div className="exploded-section" aria-hidden="true" onPointerMove={moveLight}>
      <div className="exploded-model">
        {levels.map((level, index) => (
          <div className="model-level" key={level} style={{ "--level": index } as CSSProperties}>
            <div className="model-slab">
              <i className="model-plan plan-core" />
              <i className="model-plan plan-wing" />
              <i className="model-plan plan-rooms" />
            </div>
            <span className="model-index">0{level}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
