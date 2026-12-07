// 브라우저(태블릿 등)에서 열었을 때 쓰는 파일 기능: 다운로드로 저장, 파일 선택으로 열기
export function createWebApi() {
  let dirty = false;
  window.addEventListener('beforeunload', (e) => {
    if (dirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  return {
    isWeb: true,
    async saveProject(content, _filePath, defaultName) {
      download(new Blob([content], { type: 'application/json' }), defaultName || '제목 없음.dstd');
      return defaultName;
    },
    openFile() {
      return new Promise((resolve, reject) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.dstd,image/png,image/jpeg,image/webp';
        input.addEventListener('cancel', () => resolve(null));
        input.addEventListener('change', () => {
          const file = input.files[0];
          if (!file) return resolve(null);
          const reader = new FileReader();
          reader.onerror = () => reject(new Error('파일을 읽을 수 없습니다.'));
          if (file.name.toLowerCase().endsWith('.dstd')) {
            reader.onload = () => resolve({ kind: 'project', filePath: file.name, content: reader.result });
            reader.readAsText(file);
          } else {
            reader.onload = () => resolve({ kind: 'image', filePath: file.name, dataUrl: reader.result });
            reader.readAsDataURL(file);
          }
        });
        input.click();
      });
    },
    async exportImage(dataUrl, defaultName) {
      const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      download(new Blob([bytes], { type: 'image/png' }), defaultName || '그림.png');
      return defaultName;
    },
    async exportFile(bytes, defaultName) {
      download(new Blob([bytes], { type: 'application/octet-stream' }), defaultName);
      return defaultName;
    },
    setDirty(d) {
      dirty = d;
    },
    setTitle() {},
  };
}
