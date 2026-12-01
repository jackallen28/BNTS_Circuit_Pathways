// The three microcontrollers the Smart Bin beta offers, and the course for each. A student picks a family; the board
// inside it is the one the kit has (an Uno with a Grove Base Shield, an ESP32, the Pi itself).

export const CHOICES = [
  { id: "arduino", name: "Arduino", board: "uno", course: "smartbin-arduino", app: "arduinopath",
    text: "An Arduino Uno with a Grove shield. Write blocks or C++.", chips: ["Blocks or C++", "Grove"] },
  { id: "esp", name: "ESP", board: "esp32", course: "smartbin-esp", app: "arduinopath",
    text: "An ESP board with WiFi, so your bin can talk to a phone.", chips: ["Blocks or C++", "WiFi", "Grove"] },
  { id: "pi", name: "Raspberry Pi", board: "pi", course: "smartbin-pi", app: "pipath",
    text: "This Raspberry Pi, with Python and the camera.", chips: ["Python", "Camera", "Grove"] },
];

export const choiceByBoard = (boardId) => CHOICES.find((c) => c.board === boardId || (c.id === "esp" && ["esp32", "esp32-c3", "nodemcu", "d1-mini"].includes(boardId)) || (c.id === "arduino" && ["uno", "nano", "mega"].includes(boardId))) ?? null;

/** The four stages of help every project goes through, shown as small labels (the first is the most help). */
export const STAGES = ["Watch it work", "Fill the gaps", "Build with hints", "On your own"];
