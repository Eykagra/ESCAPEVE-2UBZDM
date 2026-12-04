import { readFile } from 'node:fs/promises';

// Provide a shared Meet tab with an unmuted toolbar and real browser audio.
export async function mockMeetingTab(page) {
  const image = 'data:image/png;base64,' + (await readFile(new URL('../test/fixtures/meet-mic/unmuted-screen.png', import.meta.url))).toString('base64');
  await page.addInitScript(({ image }) => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const picture = new Image(); picture.src = image; await picture.decode();
      const canvas = document.createElement('canvas'); canvas.width = picture.width; canvas.height = picture.height;
      const draw = () => {
        const context = canvas.getContext('2d'); context.drawImage(picture, 0, 0);
        context.fillStyle = `rgb(${Date.now() % 200},40,40)`; context.fillRect(400, 80, 2, 2);
      };
      draw(); const timer = setInterval(draw, 60);
      const video = canvas.captureStream(15).getVideoTracks()[0];
      video.getSettings = () => ({ displaySurface: 'browser' });
      const stop = video.stop.bind(video); video.stop = () => { clearInterval(timer); stop(); };
      return new MediaStream([video, ...(await navigator.mediaDevices.getUserMedia()).getAudioTracks()]);
    };
  }, { image });
}
