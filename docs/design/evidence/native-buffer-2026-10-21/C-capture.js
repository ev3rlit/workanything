/* Sandboxed, local-only receiver. No Node/preload bridge and no remote content. */
let video, stream, canvas, context;
window.startCapture = async () => {
  stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: 2 },
    audio: false,
  });
  video = document.createElement("video");
  video.muted = true;
  video.srcObject = stream;
  await video.play();
  const deadline = Date.now() + 5000;
  while ((!video.videoWidth || video.readyState < 2) && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 25));
  if (!video.videoWidth)
    throw Error("선택한 창에서 첫 프레임을 받지 못했습니다");
  return { width: video.videoWidth, height: video.videoHeight };
};
window.captureFrame = (mime) => {
  if (
    !video ||
    video.readyState < 2 ||
    !stream.getVideoTracks().some((track) => track.readyState === "live")
  )
    throw Error("선택한 창 스트림이 종료되었습니다");
  const width = video.videoWidth,
    height = video.videoHeight;
  if (width < 1 || height < 1 || width > 1920 || height > 1440)
    throw Error("창 크기는 1920×1440 이하여야 합니다");
  // The receiver owns one backing buffer; requests never accumulate canvases.
  if (!canvas) {
    canvas = document.createElement("canvas");
    context = canvas.getContext("2d", {
      alpha: false,
      willReadFrequently: true,
    });
  }
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  context.drawImage(video, 0, 0);
  return {
    width: canvas.width,
    height: canvas.height,
    image: canvas.toDataURL(mime, 0.85).split(",")[1],
  };
};

window.isCaptureLive = () =>
  !!stream?.getVideoTracks().some((track) => track.readyState === "live");
