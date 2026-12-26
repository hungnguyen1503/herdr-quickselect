// Never loaded: mod.json's overlay layout shows the `quickselect` mod in resume
// mode. Herdr lists a folder as a mod, so `mod.open:quickselect-resume` can
// open it, only when it has a main.js.
import { View, div } from "gpui-kit";

export default class QuickSelectResume extends View {
  render() {
    return div();
  }
}
