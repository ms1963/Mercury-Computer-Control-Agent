export interface ScrollContainerBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  scrollTop: number;
  scrollHeight: number;
}

export interface ScrollStepResult {
  canScrollMore: boolean;
  newScrollTop: number;
  deltaY: number;
}

/**
 * Autonomous Viewport Scroller & Virtual Layout Stitcher.
 * Eliminates 'below-the-fold' blindness by scrolling scrollable panes and containers
 * when target UI elements are not visible in the initial viewport.
 */
export class AutonomousViewportScroller {
  /**
   * Executes a programmatic viewport scroll step and tracks virtual vertical offset.
   */
  public scrollDown(
    container: ScrollContainerBounds,
    stepPx: number = 300
  ): ScrollStepResult {
    const maxScroll = Math.max(0, container.scrollHeight - container.height);
    const newScrollTop = Math.min(maxScroll, container.scrollTop + stepPx);
    const deltaY = newScrollTop - container.scrollTop;

    container.scrollTop = newScrollTop;

    return {
      canScrollMore: newScrollTop < maxScroll,
      newScrollTop,
      deltaY,
    };
  }

  /**
   * Checks if an element at targetY is visible in the container viewport.
   */
  public isElementVisible(
    elementY: number,
    container: ScrollContainerBounds
  ): boolean {
    return (
      elementY >= container.scrollTop &&
      elementY <= container.scrollTop + container.height
    );
  }
}
