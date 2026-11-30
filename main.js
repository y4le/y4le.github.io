const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const canHover = window.matchMedia("(any-hover: hover)");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const preferredDarkScheme = window.matchMedia("(prefers-color-scheme: dark)");
const wordmark = document.querySelector(".wordmark");
const wordmarkDot = document.querySelector(".wordmark-dot");
const helpToggle = document.querySelector(".help-toggle");
const helpToggleMark = document.querySelector(".help-toggle-mark");
const helpStatus = document.getElementById("help-status");
let isWordmarkDotHovered = canHover.matches && (wordmarkDot?.matches(":hover") ?? false);
let isWordmarkPressed = false;
let isHelpVisible = false;

function setHelpVisible(shouldShow, { announce = false } = {}) {
  isHelpVisible = shouldShow;
  document.documentElement.dataset.help = shouldShow ? "on" : "off";
  helpToggle?.setAttribute("aria-pressed", String(shouldShow));
  const action = shouldShow ? "Hide project descriptions" : "Show project descriptions";
  helpToggle?.setAttribute("aria-label", action);
  if (helpToggle) {
    helpToggle.title = `${action} (keyboard: ?)`;
  }
  if (helpToggleMark) helpToggleMark.textContent = shouldShow ? "×" : "?";

  if (announce && helpStatus) {
    helpStatus.textContent = shouldShow
      ? "Project descriptions shown."
      : "Project descriptions hidden.";
  }
}

function getSvgRoot(media) {
  const root = media.contentDocument?.documentElement;
  return root?.namespaceURI === SVG_NAMESPACE ? root : null;
}

function getActiveColorScheme() {
  const explicitTheme = document.documentElement.dataset.theme;
  if (explicitTheme === "light" || explicitTheme === "dark") {
    return explicitTheme;
  }

  const declaredSchemes = new Set(
    getComputedStyle(document.documentElement).colorScheme.split(/\s+/),
  );
  const declaresLight = declaredSchemes.has("light");
  const declaresDark = declaredSchemes.has("dark");

  if (declaresLight !== declaresDark) {
    return declaresDark ? "dark" : "light";
  }

  return preferredDarkScheme.matches ? "dark" : "light";
}

function syncSvgColorScheme(root) {
  root.setAttribute("data-color-scheme", getActiveColorScheme());
}

function getCssAnimations(root) {
  return [...(root.ownerDocument.getAnimations?.() ?? [])];
}

function playCssAnimation(animation) {
  animation.play();

  // WebKit can resume CSS animations in embedded SVGs at their original start
  // time. Anchor pending playback to the time from pause or reset.
  const currentTime = animation.currentTime;
  const timelineTime = animation.timeline?.currentTime;
  if (
    animation.pending
    && typeof currentTime === "number"
    && typeof timelineTime === "number"
    && animation.playbackRate !== 0
  ) {
    animation.startTime = timelineTime - currentTime / animation.playbackRate;
  }
}

function resetCssAnimation(animation) {
  animation.pause();
  animation.currentTime = 0;
}

function setCssAnimations(root, shouldPlay) {
  for (const animation of getCssAnimations(root)) {
    if (shouldPlay) {
      playCssAnimation(animation);
      continue;
    }

    resetCssAnimation(animation);
  }
}

function getFinishPlan(animation) {
  const effect = animation.effect;
  const timing = effect?.getTiming?.();
  const currentIteration = effect?.getComputedTiming?.().currentIteration;

  if (!effect?.updateTiming || timing == null || currentIteration == null) {
    return null;
  }

  let endingIteration = Math.floor(currentIteration) + 1;
  const alternates = timing.direction === "alternate" || timing.direction === "alternate-reverse";

  // Alternating animations return to their initial frame every second
  // iteration. Stopping there avoids a visible jump when they are reset.
  if (alternates && endingIteration % 2 !== 0) {
    endingIteration += 1;
  }

  if (Number.isFinite(timing.iterations)) {
    endingIteration = Math.min(endingIteration, timing.iterations);
  }

  if (endingIteration <= currentIteration) {
    return null;
  }

  return {
    effect,
    endingIteration,
    originalIterations: timing.iterations,
  };
}

function getCyclePlan(animation) {
  const effect = animation.effect;
  const timing = effect?.getTiming?.();

  if (!effect?.updateTiming || timing == null) {
    return null;
  }

  const alternates = timing.direction === "alternate" || timing.direction === "alternate-reverse";
  let endingIteration = alternates ? 2 : 1;

  if (Number.isFinite(timing.iterations)) {
    endingIteration = Math.min(endingIteration, timing.iterations);
  }

  if (endingIteration <= 0) {
    return null;
  }

  return {
    effect,
    endingIteration,
    originalIterations: timing.iterations,
  };
}

function finishCssAnimationCycles(root, onFinish) {
  const pending = new Map();
  const plans = [];

  for (const animation of getCssAnimations(root)) {
    const plan = getFinishPlan(animation);

    if (plan) {
      plans.push({ animation, ...plan });
    } else {
      resetCssAnimation(animation);
    }
  }

  const cancel = () => {
    for (const [animation, plan] of pending) {
      animation.removeEventListener("finish", plan.handleFinish);
      plan.effect.updateTiming({ iterations: plan.originalIterations });
    }

    pending.clear();
  };

  for (const plan of plans) {
    const handleFinish = () => {
      plan.animation.removeEventListener("finish", handleFinish);
      plan.effect.updateTiming({ iterations: plan.originalIterations });
      resetCssAnimation(plan.animation);
      pending.delete(plan.animation);

      if (pending.size === 0) {
        onFinish();
      }
    };

    pending.set(plan.animation, { ...plan, handleFinish });
    plan.animation.addEventListener("finish", handleFinish);
  }

  for (const plan of plans) {
    plan.effect.updateTiming({ iterations: plan.endingIteration });
  }

  return { cancel, isPending: pending.size > 0 };
}

function playCssAnimationCycles(root, onFinish, shouldRepeat) {
  const pending = new Map();
  const plans = [];

  for (const animation of getCssAnimations(root)) {
    const plan = getCyclePlan(animation);

    if (!plan) {
      resetCssAnimation(animation);
      continue;
    }

    plans.push({ animation, ...plan });
  }

  const restoreAnimations = () => {
    for (const plan of plans) {
      plan.effect.updateTiming({ iterations: plan.originalIterations });
      resetCssAnimation(plan.animation);
    }
  };

  for (const plan of plans) {
    const handleFinish = () => {
      if (shouldRepeat()) {
        resetCssAnimation(plan.animation);
        playCssAnimation(plan.animation);
        return;
      }

      plan.animation.removeEventListener("finish", handleFinish);
      pending.delete(plan.animation);

      if (pending.size === 0) {
        restoreAnimations();
        onFinish();
      }
    };

    pending.set(plan.animation, { ...plan, handleFinish });
    plan.animation.addEventListener("finish", handleFinish);
    plan.effect.updateTiming({ iterations: plan.endingIteration });
    playCssAnimation(plan.animation);
  }

  const cancel = () => {
    for (const [animation, plan] of pending) {
      animation.removeEventListener("finish", plan.handleFinish);
    }

    pending.clear();
    restoreAnimations();
  };

  return { cancel, isPending: pending.size > 0 };
}

function setSmilAnimations(root, shouldPlay) {
  // Nested SVGs can have independent SMIL clocks, including Magnitude's zoom.
  for (const svg of [root, ...root.querySelectorAll("svg")]) {
    if (shouldPlay) {
      svg.unpauseAnimations?.();
    } else {
      svg.pauseAnimations?.();
      svg.setCurrentTime?.(0);
    }
  }
}

function playSvgAnimation(root) {
  setSmilAnimations(root, true);
  setCssAnimations(root, true);
}

function resetSvgAnimation(root) {
  setSmilAnimations(root, false);
  setCssAnimations(root, false);
}

function finishSvgAnimationCycle(root, onFinish) {
  const result = finishCssAnimationCycles(root, () => {
    setSmilAnimations(root, false);
    onFinish();
  });

  if (!result.isPending) {
    setSmilAnimations(root, false);
  }

  return result;
}

function playSvgAnimationCycle(root, onFinish, shouldRepeat) {
  resetSvgAnimation(root);
  setSmilAnimations(root, true);

  const result = playCssAnimationCycles(
    root,
    () => {
      setSmilAnimations(root, false);
      onFinish();
    },
    shouldRepeat,
  );

  if (!result.isPending) {
    setSmilAnimations(root, false);
  }

  return result;
}

function setupSvgCard(media) {
  const card = media.closest(".project-card");
  let isHovered = canHover.matches && card.matches(":hover");
  let animationState = "stopped";
  let cancelCycleFinish = null;
  let cancelTriggeredCycle = null;
  let shouldTriggerOnLoad = false;

  const stopAnimation = (root) => {
    shouldTriggerOnLoad = false;
    cancelCycleFinish?.();
    cancelCycleFinish = null;
    cancelTriggeredCycle?.();
    cancelTriggeredCycle = null;
    if (root) resetSvgAnimation(root);
    animationState = "stopped";
  };

  const clearInteraction = () => {
    isHovered = false;
    stopAnimation(getSvgRoot(media));
  };

  const syncAnimation = () => {
    const root = getSvgRoot(media);
    if (root) syncSvgColorScheme(root);

    if (reducedMotion.matches || document.hidden) {
      stopAnimation(root);
      return;
    }

    if (!root || animationState === "triggering") return;

    const isKeyboardFocused = document.hasFocus() && card.matches(":focus-visible");
    const shouldPlay = isHovered || isKeyboardFocused || isWordmarkDotHovered;

    if (shouldPlay) {
      cancelCycleFinish?.();
      cancelCycleFinish = null;
      playSvgAnimation(root);
      animationState = "playing";
      return;
    }

    if (animationState === "playing") {
      animationState = "finishing";
      const cycleFinish = finishSvgAnimationCycle(root, () => {
        cancelCycleFinish = null;
        animationState = "stopped";
      });

      if (cycleFinish.isPending) {
        cancelCycleFinish = cycleFinish.cancel;
      } else {
        animationState = "stopped";
      }

      return;
    }

    if (animationState === "stopped") {
      resetSvgAnimation(root);
    }
  };

  const triggerAnimationCycle = () => {
    if (reducedMotion.matches || document.hidden) {
      shouldTriggerOnLoad = false;
      return;
    }

    const root = getSvgRoot(media);
    if (!root) {
      shouldTriggerOnLoad = true;
      return;
    }

    shouldTriggerOnLoad = false;
    cancelCycleFinish?.();
    cancelCycleFinish = null;
    cancelTriggeredCycle?.();
    cancelTriggeredCycle = null;
    animationState = "triggering";

    const triggeredCycle = playSvgAnimationCycle(
      root,
      () => {
        cancelTriggeredCycle = null;
        animationState = "stopped";
        syncAnimation();
      },
      () => isWordmarkPressed,
    );

    if (triggeredCycle.isPending) {
      cancelTriggeredCycle = triggeredCycle.cancel;
    } else {
      animationState = "stopped";
      syncAnimation();
    }
  };

  media.addEventListener("load", () => {
    syncAnimation();

    if (shouldTriggerOnLoad) {
      triggerAnimationCycle();
    }
  });
  card.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "touch") return;
    isHovered = true;
    syncAnimation();
  });
  card.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "touch") return;
    isHovered = false;
    syncAnimation();
  });
  card.addEventListener("focus", syncAnimation);
  card.addEventListener("blur", syncAnimation);
  reducedMotion.addEventListener("change", syncAnimation);
  syncAnimation();

  return { clearInteraction, syncAnimation, triggerAnimationCycle };
}

const svgCards = [...document.querySelectorAll(".project-svg")].map(setupSvgCard);
const syncSvgCards = () => svgCards.forEach(({ syncAnimation }) => syncAnimation());
const clearSvgCardInteractions = () => {
  isWordmarkPressed = false;
  isWordmarkDotHovered = false;
  svgCards.forEach(({ clearInteraction }) => clearInteraction());
};
const triggerSvgCards = () => {
  for (const { triggerAnimationCycle } of svgCards) {
    triggerAnimationCycle();
  }
};

setHelpVisible(false);
helpToggle?.addEventListener("click", () => {
  setHelpVisible(!isHelpVisible);
});

document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented) {
    return;
  }

  if (event.key === "Escape" && isHelpVisible) {
    setHelpVisible(false, { announce: document.activeElement !== helpToggle });
    return;
  }

  if (event.key !== "?") return;
  const activeElement = document.activeElement;
  const acceptsText = activeElement?.isContentEditable
    || /^(INPUT|SELECT|TEXTAREA)$/.test(activeElement?.tagName ?? "");
  if (acceptsText) return;

  event.preventDefault();
  setHelpVisible(!isHelpVisible, { announce: true });
});

wordmark?.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary || event.button !== 0) {
    return;
  }

  isWordmarkPressed = true;
  wordmark.setPointerCapture?.(event.pointerId);
  triggerSvgCards();
});
wordmark?.addEventListener("pointerup", (event) => {
  if (event.isPrimary && event.button === 0) {
    isWordmarkPressed = false;
  }
});
wordmark?.addEventListener("pointercancel", () => {
  isWordmarkPressed = false;
});
wordmark?.addEventListener("click", (event) => {
  // Pointer presses begin playback on pointerdown. A zero-detail click comes
  // from a keyboard or other non-pointer activation and still needs a cycle.
  if (event.detail === 0) {
    triggerSvgCards();
  }
});

wordmarkDot?.addEventListener("pointerenter", (event) => {
  if (event.pointerType === "touch") return;
  isWordmarkDotHovered = true;
  syncSvgCards();
});
wordmarkDot?.addEventListener("pointerleave", (event) => {
  if (event.pointerType === "touch") return;
  isWordmarkDotHovered = false;
  syncSvgCards();
});

// WebKit resumes SMIL clocks when the page becomes visible, including clocks
// we paused at rest. Reapply playback state after the page is restored.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearSvgCardInteractions();
  } else {
    syncSvgCards();
  }
});
window.addEventListener("pagehide", clearSvgCardInteractions);
window.addEventListener("pageshow", (event) => {
  if (event.persisted) syncSvgCards();
});
window.addEventListener("blur", clearSvgCardInteractions);
window.addEventListener("focus", syncSvgCards);

new MutationObserver(syncSvgCards).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["class", "data-theme", "style"],
});
preferredDarkScheme.addEventListener("change", syncSvgCards);
