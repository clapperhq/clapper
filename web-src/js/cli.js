import { $, boot, toast } from "./lib/site.js";

boot();
$("#cl-copy").onclick = () => navigator.clipboard.writeText($("#cl-cmd").textContent).then(() => toast("Copied"), () => toast("The browser refused to copy. Select the line instead.", true));
