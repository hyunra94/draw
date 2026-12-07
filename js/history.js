// 실행 취소 / 다시 실행
// 각 명령은 { undo(), redo(), label } 를 가진다.

const MAX_STEPS = 80;

export class History {
  constructor(onChange) {
    this.undoStack = [];
    this.redoStack = [];
    this.onChange = onChange;
  }

  push(cmd) {
    this.undoStack.push(cmd);
    if (this.undoStack.length > MAX_STEPS) this.undoStack.shift();
    this.redoStack.length = 0;
    this.onChange?.();
  }

  undo() {
    const cmd = this.undoStack.pop();
    if (!cmd) return false;
    cmd.undo();
    this.redoStack.push(cmd);
    this.onChange?.();
    return true;
  }

  redo() {
    const cmd = this.redoStack.pop();
    if (!cmd) return false;
    cmd.redo();
    this.undoStack.push(cmd);
    this.onChange?.();
    return true;
  }

  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.onChange?.();
  }
}

/** 레이어 픽셀 변경을 기록. rect 영역의 전/후 ImageData를 저장 */
export function pixelCommand(layer, rect, before, after, label = '그리기') {
  return {
    label,
    undo() { layer.ctx.putImageData(before, rect.x, rect.y); },
    redo() { layer.ctx.putImageData(after, rect.x, rect.y); },
  };
}

/** 사각형을 캔버스 범위로 자르고 정수화. 비어 있으면 null */
export function clampRect(r, w, h) {
  const x0 = Math.max(0, Math.floor(r.x0));
  const y0 = Math.max(0, Math.floor(r.y0));
  const x1 = Math.min(w, Math.ceil(r.x1));
  const y1 = Math.min(h, Math.ceil(r.y1));
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
