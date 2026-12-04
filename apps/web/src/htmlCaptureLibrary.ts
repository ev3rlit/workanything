import library from "html-to-image/dist/html-to-image.js?raw";
import license from "html-to-image/LICENSE?raw";
export const captureScript = `/* ${license.replaceAll("*/", "* /")} */\n${library}`;
