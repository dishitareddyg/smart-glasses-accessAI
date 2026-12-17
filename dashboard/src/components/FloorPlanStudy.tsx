import {
  useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent,
} from "react";
import { useAppData } from "../lib/appdata";
import { drawFloorStudy, drawFloorSurvey, studyHeight, studyWidth } from "./floorStudy";

const editorialCopy = {
  en: {
    title: "We map buildings so you don’t go in circles.",
    intro: "AccessAI smart glasses use indoor maps and live guidance to help you find the right route.",
    study: "Floor plan",
    lens: "Move over the plan to reveal its 3D model.",
    model: "3D view",
    section: "Exploded section",
  },
  hi: {
    title: "हम इमारतों के नक्शे बनाते हैं, ताकि आपको चक्कर न लगाने पड़ें।",
    intro: "AccessAI के स्मार्ट चश्मे इमारत के अंदर के नक्शों और लाइव मार्गदर्शन से सही रास्ता ढूँढने में मदद करते हैं।",
    study: "मंज़िल का नक्शा",
    lens: "3D मॉडल देखने के लिए नक्शे पर कर्सर घुमाएँ।",
    model: "3D दृश्य",
    section: "भवन की अलग-अलग मंज़िलें",
  },
  kn: {
    title: "ದಾರಿ ಹುಡುಕುತ್ತಾ ಸುತ್ತಾಡಬೇಕಾಗದಂತೆ ನಾವು ಕಟ್ಟಡಗಳ ನಕ್ಷೆಗಳನ್ನು ರೂಪಿಸುತ್ತೇವೆ.",
    intro: "AccessAI ಸ್ಮಾರ್ಟ್ ಕನ್ನಡಕವು ಒಳಾಂಗಣ ನಕ್ಷೆಗಳು ಮತ್ತು ನೇರ ಮಾರ್ಗದರ್ಶನದ ಮೂಲಕ ಸರಿಯಾದ ದಾರಿ ಹುಡುಕಲು ನೆರವಾಗುತ್ತದೆ.",
    study: "ಮಹಡಿ ನಕ್ಷೆ",
    lens: "3D ಮಾದರಿಯನ್ನು ನೋಡಲು ನಕ್ಷೆಯ ಮೇಲೆ ಕರ್ಸರ್ ಚಲಿಸಿ.",
    model: "3D ನೋಟ",
    section: "ಕಟ್ಟಡದ ಪ್ರತ್ಯೇಕ ಮಹಡಿಗಳು",
  },
};

const interactivePointer = window.matchMedia(
  "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
);
const walkDuration = 5000;
const revealDuration = 700;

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

export function FloorPlanStudy() {
  const copy = useEditorialCopy();
  const titleId = useId();
  const stage = useRef<HTMLDivElement>(null);
  const plan = useRef<HTMLCanvasElement>(null);
  const survey = useRef<HTMLCanvasElement>(null);
  const model = useRef<HTMLCanvasElement>(null);
  const frame = useRef(0);
  const surveyFrame = useRef(0);
  const position = useRef<[number, number]>([0, 0]);
  const [showModel, setShowModel] = useState(false);

  function finishSurvey() {
    cancelAnimationFrame(surveyFrame.current);
    surveyFrame.current = 0;
    stage.current?.removeAttribute("data-survey");
  }

  useLayoutEffect(() => {
    const context = plan.current?.getContext("2d");
    if (context) drawFloorStudy(context, "plan");

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const surface = stage.current;
    const scan = survey.current?.getContext("2d");
    if (motion.matches || !surface || !scan) return;

    surface.dataset.survey = "active";
    drawFloorSurvey(scan, 0, 0);
    const start = performance.now();
    const renderSurvey = (time: number) => {
      const elapsed = Math.max(0, time - start);
      if (elapsed >= walkDuration + revealDuration) {
        finishSurvey();
        return;
      }
      const walkProgress = Math.min(elapsed / walkDuration, 1);
      const revealProgress = Math.max(0, (elapsed - walkDuration) / revealDuration);
      drawFloorSurvey(scan, walkProgress, revealProgress);
      surveyFrame.current = requestAnimationFrame(renderSurvey);
    };
    surveyFrame.current = requestAnimationFrame(renderSurvey);
    motion.addEventListener("change", finishSurvey);
    return () => {
      finishSurvey();
      motion.removeEventListener("change", finishSurvey);
    };
  }, []);

  useEffect(() => {
    if (showModel) {
      const context = model.current?.getContext("2d");
      if (context) drawFloorStudy(context, "model");
    }
    return () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [showModel]);

  function moveLens(event: PointerEvent<HTMLDivElement>) {
    if (showModel || stage.current?.dataset.survey || event.pointerType === "touch") return;
    const bounds = event.currentTarget.getBoundingClientRect();
    position.current = [
      (event.clientX - bounds.left) / bounds.width,
      (event.clientY - bounds.top) / bounds.height,
    ];
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const context = model.current?.getContext("2d");
      const surface = stage.current;
      if (!context || !surface) return;
      const [x, y] = position.current;
      drawFloorStudy(context, "lens", [x * studyWidth, y * studyHeight]);
      surface.style.setProperty("--lens-x", `${x * 100}%`);
      surface.style.setProperty("--lens-y", `${y * 100}%`);
      surface.dataset.lens = "active";
    });
  }

  function hideLens() {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    stage.current?.removeAttribute("data-lens");
  }

  return (
    <figure className="floor-plan-study" aria-labelledby={titleId}>
      <div
        ref={stage}
        className="study-plan"
        data-view={showModel ? "model" : "plan"}
        onPointerMove={moveLens}
        onPointerLeave={hideLens}
        onPointerCancel={hideLens}
        aria-hidden="true"
      >
        <canvas ref={plan} className="study-plan-flat" width={studyWidth} height={studyHeight} />
        <canvas ref={survey} className="study-plan-survey" width={studyWidth} height={studyHeight} />
        <canvas ref={model} className="study-plan-model" width={studyWidth} height={studyHeight} />
        <div className="study-glasses"><i /><i /></div>
      </div>
      <figcaption>
        <div className="study-caption">
          <span id={titleId}>{copy.study}</span>
          <span className="study-hint">{copy.lens}</span>
        </div>
        <button
          type="button"
          className="btn small study-toggle"
          aria-pressed={showModel}
          onClick={() => {
            finishSurvey();
            hideLens();
            setShowModel(!showModel);
          }}
        >
          {copy.model}
        </button>
      </figcaption>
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
