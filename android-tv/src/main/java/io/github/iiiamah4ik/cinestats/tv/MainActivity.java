package io.github.iiiamah4ik.cinestats.tv;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.util.Locale;

public final class MainActivity extends Activity {
    private static final String HOME = "https://iiiamah4ik.github.io/movieLibrari/";
    private static final String HOST = "iiiamah4ik.github.io";
    private static final String PROJECT_PATH = "/movieLibrari/";
    private static final int BACKGROUND = Color.rgb(17, 20, 28);
    private static final int ACCENT = Color.rgb(169, 154, 245);

    private WebView web;
    private FrameLayout root;
    private CursorView cursor;
    private LinearLayout errorPanel;
    private boolean failed = false;
    private float pointerX;
    private float pointerY;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        root.setBackgroundColor(BACKGROUND);
        setContentView(root);

        try {
            createWebView();
        } catch (RuntimeException unavailable) {
            // Some older TV firmware has no usable Android System WebView.
            showBrowserFallback();
            showFullscreen();
            return;
        }
        root.addView(web, fullSize());

        cursor = new CursorView(this);
        cursor.setFocusable(false);
        cursor.setClickable(false);
        cursor.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        root.addView(cursor, fullSize());

        root.addOnLayoutChangeListener((view, l, t, r, b, oldL, oldT, oldR, oldB) -> {
            if (oldR == oldL || oldB == oldT) {
                pointerX = web.getWidth() / 2f;
                pointerY = web.getHeight() / 2f;
            }
            clampPointer();
            cursor.invalidate();
        });
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            cursor.invalidate();
            return insets;
        });

        showFullscreen();
        web.loadUrl(HOME);
    }

    private void createWebView() {
        web = new WebView(this);
        web.setBackgroundColor(BACKGROUND);
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        WebView.setWebContentsDebuggingEnabled(false);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, false);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                return handleNavigation(request.getUrl(), request.hasGesture());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleNavigation(Uri.parse(url), true);
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                if (!isCineStats(Uri.parse(url))) {
                    view.stopLoading();
                    showError();
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (!failed && isCineStats(Uri.parse(url))) cursor.invalidate();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showError();
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame() && response.getStatusCode() >= 400) showError();
            }
        });
    }

    private static boolean isCineStats(Uri uri) {
        if (uri == null || !"https".equalsIgnoreCase(uri.getScheme())
                || !HOST.equalsIgnoreCase(uri.getHost())
                || uri.getUserInfo() != null
                || (uri.getPort() != -1 && uri.getPort() != 443)) return false;
        String path = uri.getPath();
        return path != null && (path.equals("/movieLibrari") || path.startsWith(PROJECT_PATH))
                && !path.contains("/../") && !path.endsWith("/..");
    }

    private boolean handleNavigation(Uri uri, boolean userGesture) {
        if (isCineStats(uri)) return false;

        // TMDB links open in a separate browser. Other main-frame URLs are blocked.
        String host = uri.getHost();
        if (userGesture && "https".equalsIgnoreCase(uri.getScheme())
                && ("www.themoviedb.org".equalsIgnoreCase(host) || "themoviedb.org".equalsIgnoreCase(host))
                && uri.getUserInfo() == null && (uri.getPort() == -1 || uri.getPort() == 443)) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (ActivityNotFoundException e) {
                Toast.makeText(this, "Нет браузера для открытия ссылки", Toast.LENGTH_SHORT).show();
            }
        }
        return true;
    }

    private void showBrowserFallback() {
        failed = true;
        if (web != null) {
            web.destroy();
            web = null;
        }
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER);
        panel.setPadding(dp(24), dp(24), dp(24), dp(24));

        TextView message = new TextView(this);
        message.setText("Android System WebView недоступен.\nОбнови системный WebView или открой сайт в браузере.");
        message.setTextColor(Color.WHITE);
        message.setTextSize(20);
        message.setGravity(Gravity.CENTER);
        panel.addView(message);

        Button openBrowser = new Button(this);
        openBrowser.setText("Открыть в браузере");
        openBrowser.setOnClickListener(view -> {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(HOME)));
            } catch (ActivityNotFoundException e) {
                Toast.makeText(this, "Браузер не найден", Toast.LENGTH_SHORT).show();
            }
        });
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(dp(260), dp(56));
        params.topMargin = dp(20);
        panel.addView(openBrowser, params);
        root.addView(panel, fullSize());
        openBrowser.requestFocus();
    }

    private void showError() {
        if (failed) return;
        failed = true;
        cursor.setVisibility(View.GONE);
        errorPanel = new LinearLayout(this);
        errorPanel.setOrientation(LinearLayout.VERTICAL);
        errorPanel.setGravity(Gravity.CENTER);
        errorPanel.setBackgroundColor(BACKGROUND);
        errorPanel.setPadding(dp(24), dp(24), dp(24), dp(24));

        TextView message = new TextView(this);
        message.setText("Не удалось открыть CineStats.\nПроверь подключение к интернету.");
        message.setTextColor(Color.WHITE);
        message.setTextSize(20);
        message.setGravity(Gravity.CENTER);
        errorPanel.addView(message);

        Button retry = new Button(this);
        retry.setText("Повторить");
        retry.setOnClickListener(view -> {
            root.removeView(errorPanel);
            errorPanel = null;
            failed = false;
            cursor.setVisibility(View.VISIBLE);
            web.requestFocus();
            web.loadUrl(HOME);
        });

        LinearLayout.LayoutParams buttonParams = new LinearLayout.LayoutParams(dp(220), dp(56));
        buttonParams.topMargin = dp(20);
        errorPanel.addView(retry, buttonParams);
        root.addView(errorPanel, fullSize());
        retry.requestFocus();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (web == null || failed || isKeyboardVisible()) return super.dispatchKeyEvent(event);
        int key = event.getKeyCode();
        boolean navigation = key == KeyEvent.KEYCODE_DPAD_LEFT || key == KeyEvent.KEYCODE_DPAD_RIGHT
                || key == KeyEvent.KEYCODE_DPAD_UP || key == KeyEvent.KEYCODE_DPAD_DOWN;
        boolean select = key == KeyEvent.KEYCODE_DPAD_CENTER || key == KeyEvent.KEYCODE_ENTER
                || key == KeyEvent.KEYCODE_NUMPAD_ENTER || key == KeyEvent.KEYCODE_BUTTON_A;
        boolean scroll = key == KeyEvent.KEYCODE_PAGE_UP || key == KeyEvent.KEYCODE_PAGE_DOWN;

        if (!navigation && !select && !scroll) return super.dispatchKeyEvent(event);

        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            if (navigation) movePointer(key, event.getRepeatCount());
            if (select && event.getRepeatCount() == 0) clickPointer();
            if (scroll) scrollAtPointer(key == KeyEvent.KEYCODE_PAGE_DOWN ? 0.75f : -0.75f);
        }
        return true;
    }

    private void movePointer(int key, int repeats) {
        if (web.getWidth() == 0 || web.getHeight() == 0) return;
        float step = Math.max(dp(14), Math.min(web.getWidth(), web.getHeight()) * 0.032f);
        if (repeats > 3) step *= 1.6f;

        float margin = dp(20);
        switch (key) {
            case KeyEvent.KEYCODE_DPAD_LEFT:
                pointerX -= step;
                break;
            case KeyEvent.KEYCODE_DPAD_RIGHT:
                pointerX += step;
                break;
            case KeyEvent.KEYCODE_DPAD_UP:
                if (pointerY <= margin + step) scrollAtPointer(-0.16f);
                pointerY -= step;
                break;
            case KeyEvent.KEYCODE_DPAD_DOWN:
                if (pointerY >= web.getHeight() - margin - step) scrollAtPointer(0.16f);
                pointerY += step;
                break;
        }
        clampPointer();
        cursor.invalidate();
    }

    private void clampPointer() {
        if (web.getWidth() <= 0 || web.getHeight() <= 0) return;
        float margin = dp(12);
        pointerX = Math.max(margin, Math.min(web.getWidth() - margin, pointerX));
        pointerY = Math.max(margin, Math.min(web.getHeight() - margin, pointerY));
    }

    private void clickPointer() {
        if (web.getWidth() <= 0 || web.getHeight() <= 0) return;
        clampPointer();
        web.requestFocus();
        long now = SystemClock.uptimeMillis();
        MotionEvent down = MotionEvent.obtain(now, now, MotionEvent.ACTION_DOWN, pointerX, pointerY, 0);
        MotionEvent up = MotionEvent.obtain(now, now, MotionEvent.ACTION_UP, pointerX, pointerY, 0);
        down.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        up.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        web.dispatchTouchEvent(down);
        web.dispatchTouchEvent(up);
        down.recycle();
        up.recycle();
    }

    private void scrollAtPointer(float fraction) {
        if (web.getWidth() <= 0 || web.getHeight() <= 0 || !isCurrentPageTrusted()) return;
        // Scroll the element under the cursor, including scrollable modal dialogs.
        // All interpolated values are numeric coordinates from the local remote.
        String script = String.format(Locale.US,
                "(function(){var x=Math.min(innerWidth-1,innerWidth*%.6f);" +
                "var y=Math.min(innerHeight-1,innerHeight*%.6f);" +
                "var dy=innerHeight*%.6f;var el=document.elementFromPoint(x,y);" +
                "while(el&&el!==document.documentElement){" +
                "var style=getComputedStyle(el);" +
                "if(/auto|scroll|overlay/.test(style.overflowY)&&el.scrollHeight>el.clientHeight){" +
                "var previous=el.scrollTop;el.scrollTop+=dy;if(el.scrollTop!==previous)return;}" +
                "el=el.parentElement;}window.scrollBy(0,dy);})();",
                pointerX / web.getWidth(), pointerY / web.getHeight(), fraction);
        web.evaluateJavascript(script, null);
    }

    private boolean isCurrentPageTrusted() {
        String url = web.getUrl();
        return url != null && isCineStats(Uri.parse(url));
    }

    private boolean isKeyboardVisible() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsets insets = root.getRootWindowInsets();
            return insets != null && insets.isVisible(WindowInsets.Type.ime());
        }
        android.graphics.Rect visible = new android.graphics.Rect();
        root.getWindowVisibleDisplayFrame(visible);
        return root.getRootView().getHeight() - visible.bottom > dp(150);
    }

    @Override
    public void onBackPressed() {
        if (web == null) {
            finish();
            return;
        }
        if (isKeyboardVisible()) {
            InputMethodManager keyboard = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
            if (keyboard != null) keyboard.hideSoftInputFromWindow(web.getWindowToken(), 0);
            return;
        }

        if (!failed && isCurrentPageTrusted()) {
            // CineStats uses Escape to close its own modal windows.
            web.evaluateJavascript(
                    "(function(){if(!document.querySelector('[role=dialog]'))return false;" +
                    "document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));return true;})();",
                    result -> {
                        if (!"true".equals(result)) navigateBack();
                    });
        } else {
            navigateBack();
        }
    }

    private void navigateBack() {
        if (!failed && web.canGoBack()) web.goBack();
        else finish();
    }

    private void showFullscreen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(WindowInsets.Type.systemBars());
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && root != null && !isKeyboardVisible()) showFullscreen();
    }

    @Override
    protected void onPause() {
        if (web != null) {
            web.onPause();
            CookieManager.getInstance().flush();
        }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            root.removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    private int dp(float value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private static FrameLayout.LayoutParams fullSize() {
        return new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT);
    }

    private final class CursorView extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        CursorView(Context context) {
            super(context);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            if (failed || isKeyboardVisible()) return;

            float radius = dp(9);
            paint.setColor(BACKGROUND);
            paint.setStyle(Paint.Style.FILL);
            canvas.drawCircle(pointerX, pointerY, radius, paint);
            paint.setColor(ACCENT);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(dp(2));
            canvas.drawCircle(pointerX, pointerY, radius, paint);
            paint.setStyle(Paint.Style.FILL);
            canvas.drawCircle(pointerX, pointerY, dp(2), paint);
        }
    }
}
