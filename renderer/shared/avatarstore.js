/* Your own 3D avatar for Todo in the browser and phone versions: the .vrm or .glb file you upload
   is kept in this browser (IndexedDB), and Todo's frame reads it from there.
   The desktop app keeps it in its own folder instead (main.js). */
(function () {
  const MAX_MB = 80;
  function open() {
    return new Promise((resolve, reject) => {
      const r = indexedDB.open('tt-avatar', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('files');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  async function tx(mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction('files', mode);
      const req = fn(t.objectStore('files'));
      t.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
      t.onerror = t.onabort = () => { db.close(); reject(t.error || new Error('Could not save the avatar in this browser.')); };
    });
  }
  function pick() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.vrm,.glb,model/gltf-binary';
      input.onchange = () => resolve(input.files[0] || null);
      input.click();
    });
  }
  // .vrm and .glb are both binary glTF files: they start with "glTF"
  async function check(file) {
    if (file.size > MAX_MB * 1024 * 1024) throw new Error(`That file is ${Math.round(file.size / 1048576)} MB. Please use a 3D avatar under ${MAX_MB} MB.`);
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (String.fromCharCode(...head) !== 'glTF') throw new Error('Please choose a 3D avatar file (.vrm or .glb). Pictures such as .png or .jpg cannot be used.');
  }
  window.TTAvatarStore = {
    pick,
    async save(file) {
      await check(file);
      await tx('readwrite', (s) => s.put(file, 'avatar'));
    },
    get: () => tx('readonly', (s) => s.get('avatar')).catch(() => null),
    clear: () => tx('readwrite', (s) => s.delete('avatar')).catch(() => {}),
    async url() {
      const blob = await this.get();
      return blob ? URL.createObjectURL(blob) : null;
    },
    // what the browser versions put in tt.companion; `act` runs a setSettings action
    bridge(act) {
      return {
        chooseAvatar: async () => {
          const file = await pick();
          if (!file) return false;
          await this.save(file);
          await act('setSettings', { companion: { vrmFile: file.name, vrmVersion: Date.now() } });
          return true;
        },
        resetAvatar: async () => {
          await this.clear();
          await act('setSettings', { companion: { vrmFile: '' } });
          return true;
        },
        avatarUrl: () => this.url(),
      };
    },
  };
})();
