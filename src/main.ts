import './style.css';
import { Store } from './store';
import { UI, showError } from './ui';
import { newStory } from './model';

const st = new Store();
const ui = new UI(st);
(window as any).storycraft = { st, ui }; // for tests and debugging

async function boot() {
  try {
    ui.start();
    st.load(newStory());
    ui.loaded(true, false);
    await ui.welcome(false);
  } catch (e) {
    showError(e);
  }
}
boot();
