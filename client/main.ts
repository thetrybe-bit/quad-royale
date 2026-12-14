import './styles.css';
import { ClientController } from './backend/controller.js';
import { AppShell } from './frontend/appShell.js';

/** Pure web client composition root wiring `ClientController` (backend) and `AppShell` (frontend). */
function bootstrap(): void {
  const controller = new ClientController();
  const shell = new AppShell(controller);
  shell.mount();
}

bootstrap();
