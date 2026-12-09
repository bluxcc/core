import { useEffect, useRef } from 'react';

type TelegramWidgetProps = {
  botUsername: string;
  onAuth: (user: Record<string, unknown>) => void;
};

const CALLBACK = '__bluxTelegramAuth';

type TelegramWindow = Window & {
  [CALLBACK]?: (user: Record<string, unknown>) => void;
};

// Telegram reads document.currentScript and the customer's URL. A same-origin
// frame gives the widget its own document, where the script is discoverable
// and the site's CSS cannot reach the widget.
const TelegramWidget = ({ botUsername, onAuth }: TelegramWidgetProps) => {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const onAuthRef = useRef(onAuth);
  onAuthRef.current = onAuth;

  useEffect(() => {
    const frame = frameRef.current;
    const widgetDocument = frame?.contentDocument;
    const widgetWindow = frame?.contentWindow as TelegramWindow | null | undefined;
    const name = botUsername.replace(/^@/, '').trim();
    if (!frame || !widgetDocument || !widgetWindow || !name) {
      return;
    }

    // Opening the initial about:blank document gives it the parent's URL,
    // which Telegram uses for its allowed origin and return URL.
    widgetDocument.open();
    const html = widgetDocument.createElement('html');
    const body = widgetDocument.createElement('body');
    body.style.cssText = 'display:flex;width:max-content;height:max-content;margin:0';
    html.style.overflow = 'hidden';
    html.append(body);
    widgetDocument.append(
      widgetDocument.implementation.createDocumentType('html', '', ''),
      html,
    );
    widgetDocument.close();

    widgetWindow[CALLBACK] = (user) => {
      onAuthRef.current(user);
    };

    const script = widgetDocument.createElement('script');
    script.async = true;
    script.src = 'https://telegram.org/js/telegram-widget.js?22';
    script.setAttribute('data-telegram-login', name);
    script.setAttribute('data-size', 'large');
    script.setAttribute('data-radius', '8');
    script.setAttribute('data-request-access', 'write');
    script.setAttribute('data-onauth', `${CALLBACK}(user)`);
    body.appendChild(script);

    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) {
        frame.width = String(Math.ceil(width));
        frame.height = String(Math.ceil(height));
      }
    });
    observer.observe(body);

    return () => {
      observer.disconnect();
      delete widgetWindow[CALLBACK];
      body.replaceChildren();
    };
  }, [botUsername]);

  return (
    <div className="bluxcc:mt-2 bluxcc:flex bluxcc:min-h-10 bluxcc:justify-center">
      <iframe
        ref={frameRef}
        title="Telegram"
        width={238}
        height={40}
        style={{ border: 0 }}
      />
    </div>
  );
};

export default TelegramWidget;
