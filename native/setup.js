import { Capacitor } from "@capacitor/core";
import { TextToSpeech } from "@capacitor-community/text-to-speech";
import { installAndroidSpeech } from "./android-speech.js";

// styles.css hides what the store apps can't do: voice commands, Explain and Translate.
document.documentElement.dataset.native = Capacitor.getPlatform();
document.querySelector('[data-profile="lang"] span span').textContent = "Slow, clear speech.";

// Android's web view has no speech of its own. The iPhone's does.
if (Capacitor.getPlatform() === "android") installAndroidSpeech(TextToSpeech);
