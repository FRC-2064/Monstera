import App from './App.svelte';
import { mount } from 'svelte';
import './app.css';

if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

const target = document.getElementById('app')!;
mount(App, { target });
