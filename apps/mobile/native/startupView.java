package com.toonflow.mobile;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.os.SystemClock;
import android.text.TextPaint;
import android.text.TextUtils;
import android.view.View;
import java.util.ArrayDeque;
import java.util.Iterator;
import java.util.Locale;

/**
 * 启动画面：灰白纸张质感 + 实时启动日志。日志来自真实的 Bun 进程输出和 Activity 启动阶段。
 */
public class startupView extends View {
  private static final int background = Color.rgb(244, 243, 239);
  private static final int ink = Color.rgb(30, 34, 40);
  private static final int muted = Color.rgb(111, 116, 124);
  private static final int faint = Color.rgb(155, 159, 166);
  private static final int hairline = Color.rgb(218, 216, 210);
  private static final int card = Color.rgb(251, 250, 248);
  private static final int accent = Color.rgb(47, 111, 235);
  private static final int errorColor = Color.rgb(174, 58, 46);

  private static final class LogLine {
    final String text;
    final boolean stage;

    LogLine(String text, boolean stage) {
      this.text = text;
      this.stage = stage;
    }
  }

  private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
  private final TextPaint text = new TextPaint(Paint.ANTI_ALIAS_FLAG);
  private final Typeface sans = Typeface.create("sans-serif", Typeface.NORMAL);
  private final Typeface sansBold = Typeface.create("sans-serif", Typeface.BOLD);
  private final Typeface monospace = Typeface.create(Typeface.MONOSPACE, Typeface.NORMAL);
  private final Typeface monospaceBold = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD);
  private final ArrayDeque<LogLine> logs = new ArrayDeque<>();
  private final float density;
  private final float scaledDensity;
  private final String version;
  private String stage = "准备运行环境";
  private long startedAt = SystemClock.uptimeMillis();

  public startupView(Context context, String version) {
    super(context);
    this.version = version == null ? "" : version;
    density = getResources().getDisplayMetrics().density;
    scaledDensity = getResources().getDisplayMetrics().scaledDensity;
    setBackgroundColor(background);
    setContentDescription("Toonflow 正在启动");
    setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
  }

  private float dp(float value) {
    return value * density;
  }

  private float sp(float value) {
    return value * scaledDensity;
  }

  public void setStage(String next) {
    if (next == null) return;
    String value = next.trim();
    if (value.isEmpty()) return;
    stage = value;
    logs.addLast(new LogLine("› " + value, true));
    trimLogs();
    invalidate();
  }

  public void addLog(String line) {
    if (line == null) return;
    String value = line.replace('\r', ' ').trim();
    if (value.isEmpty()) return;
    if (value.length() > 800) value = value.substring(0, 800) + "…";
    logs.addLast(new LogLine(value, false));
    trimLogs();
    invalidate();
  }

  public void reset(String title) {
    logs.clear();
    stage = title;
    startedAt = SystemClock.uptimeMillis();
    setVisibility(VISIBLE);
    setStage(title);
  }

  private void trimLogs() {
    while (logs.size() > 60) logs.removeFirst();
  }

  @Override
  protected void onDraw(Canvas canvas) {
    super.onDraw(canvas);
    float width = getWidth();
    float height = getHeight();
    if (width <= 0 || height <= 0) return;
    float now = SystemClock.uptimeMillis();
    float elapsed = (now - startedAt) / 1000f;
    float time = now / 1000f;

    // 纸张背景上的浅色圆环，给灰白底色一点空间层次。
    paint.setStyle(Paint.Style.STROKE);
    paint.setStrokeWidth(dp(1));
    paint.setColor(Color.rgb(232, 230, 225));
    float unit = Math.min(width, height);
    canvas.drawCircle(width * 0.08f, height * 0.12f, unit * 0.3f, paint);
    canvas.drawCircle(width * 0.08f, height * 0.12f, unit * 0.44f, paint);
    paint.setStyle(Paint.Style.FILL);

    float marginX = Math.max(dp(26), Math.min(dp(64), width * 0.055f));
    float marginY = Math.max(dp(20), Math.min(dp(46), height * 0.05f));
    drawBrand(canvas, width, marginX, marginY);

    boolean wide = width / density >= 720f;
    boolean shortHeight = height / density < 560f;
    if (wide) drawWide(canvas, width, height, marginX, marginY, elapsed, time, shortHeight);
    else drawCompact(canvas, width, height, marginX, marginY, elapsed, time);
    if (isAttachedToWindow()) postInvalidateDelayed(80);
  }

  private void drawBrand(Canvas canvas, float width, float marginX, float marginY) {
    float box = dp(30);
    paint.setColor(ink);
    canvas.drawRoundRect(marginX, marginY, marginX + box, marginY + box, dp(8), dp(8), paint);

    text.setTypeface(sansBold);
    text.setTextSize(sp(17));
    text.setLetterSpacing(0f);
    text.setColor(Color.WHITE);
    text.setTextAlign(Paint.Align.CENTER);
    Paint.FontMetrics markMetrics = text.getFontMetrics();
    float markBaseline = marginY + box / 2f - (markMetrics.ascent + markMetrics.descent) / 2f;
    canvas.drawText("T", marginX + box / 2f, markBaseline, text);

    text.setTypeface(sansBold);
    text.setTextSize(sp(12.5f));
    text.setLetterSpacing(0.18f);
    text.setColor(ink);
    text.setTextAlign(Paint.Align.LEFT);
    canvas.drawText("TOONFLOW", marginX + box + dp(12), marginY + box / 2f + dp(4.5f), text);

    if (!version.isEmpty()) {
      text.setTypeface(monospace);
      text.setTextSize(sp(11));
      text.setLetterSpacing(0f);
      text.setColor(muted);
      text.setTextAlign(Paint.Align.RIGHT);
      canvas.drawText("v" + version, width - marginX, marginY + box / 2f + dp(4), text);
    }
  }

  private void drawWide(Canvas canvas, float width, float height, float marginX, float marginY, float elapsed, float time, boolean shortHeight) {
    float contentTop = marginY + dp(shortHeight ? 66 : 96);
    float contentBottom = height - marginY - dp(shortHeight ? 22 : 32);
    float leftWidth = Math.min(dp(360), (width - marginX * 2f) * 0.38f);

    paint.setColor(hairline);
    paint.setStrokeWidth(dp(1));
    canvas.drawLine(marginX + leftWidth + dp(23), contentTop, marginX + leftWidth + dp(23), contentBottom, paint);

    float y = contentTop + dp(shortHeight ? 2 : 16);
    text.setTypeface(sansBold);
    text.setTextSize(sp(10.5f));
    text.setLetterSpacing(0.18f);
    text.setColor(muted);
    text.setTextAlign(Paint.Align.LEFT);
    canvas.drawText("LOCAL STARTUP", marginX, y + dp(10), text);

    y += dp(shortHeight ? 28 : 34);
    float titleSize = shortHeight ? 34 : 42;
    text.setLetterSpacing(-0.01f);
    text.setTypeface(sansBold);
    text.setTextSize(sp(titleSize));
    text.setColor(ink);
    canvas.drawText("正在启动", marginX, y + dp(titleSize), text);
    y += dp(shortHeight ? 40 : 50);

    text.setLetterSpacing(0f);
    text.setTypeface(sans);
    text.setTextSize(sp(13));
    text.setColor(muted);
    canvas.drawText("本地服务与画布环境正在准备，", marginX, y + dp(14), text);
    y += dp(22);
    if (!shortHeight) {
      canvas.drawText("完成后自动进入工作区。", marginX, y + dp(14), text);
      y += dp(22);
    }

    y += dp(shortHeight ? 22 : 34);
    float pulse = 0.4f + 0.6f * (float) (0.5 + 0.5 * Math.sin(time * 4.2f));
    paint.setColor(accent);
    paint.setAlpha((int) (255 * pulse));
    canvas.drawCircle(marginX + dp(5), y - dp(5), dp(4), paint);
    paint.setAlpha(255);
    text.setTypeface(sansBold);
    text.setTextSize(sp(14));
    text.setColor(ink);
    float stageLeft = marginX + dp(18);
    CharSequence fittedStage = TextUtils.ellipsize(stage, text, Math.max(dp(20), marginX + leftWidth - stageLeft), TextUtils.TruncateAt.END);
    canvas.drawText(fittedStage.toString(), stageLeft, y, text);

    float trackY = y + dp(22);
    drawProgress(canvas, marginX, trackY, leftWidth, time);
    if (!shortHeight) {
      text.setTypeface(sans);
      text.setTextSize(sp(11.5f));
      text.setColor(faint);
      canvas.drawText("右侧为实际启动日志，实时输出", marginX, trackY + dp(30), text);
    }

    float terminalLeft = marginX + leftWidth + dp(48);
    drawTerminal(canvas, terminalLeft, contentTop, width - marginX, contentBottom, elapsed, time);
  }

  private void drawCompact(Canvas canvas, float width, float height, float marginX, float marginY, float elapsed, float time) {
    float y = marginY + dp(52);
    text.setTypeface(sansBold);
    text.setTextSize(sp(10.5f));
    text.setLetterSpacing(0.16f);
    text.setColor(muted);
    text.setTextAlign(Paint.Align.LEFT);
    canvas.drawText("LOCAL STARTUP", marginX, y + dp(10), text);
    y += dp(27);
    text.setLetterSpacing(-0.01f);
    text.setTypeface(sansBold);
    text.setTextSize(sp(30));
    text.setColor(ink);
    canvas.drawText("正在启动", marginX, y + dp(30), text);
    y += dp(42);
    text.setLetterSpacing(0f);
    text.setTypeface(sans);
    text.setTextSize(sp(12));
    text.setColor(muted);
    canvas.drawText("本地服务与画布环境正在准备，", marginX, y + dp(14), text);
    y += dp(26);
    float pulse = 0.4f + 0.6f * (float) (0.5 + 0.5 * Math.sin(time * 4.2f));
    paint.setColor(accent);
    paint.setAlpha((int) (255 * pulse));
    canvas.drawCircle(marginX + dp(5), y - dp(5), dp(4), paint);
    paint.setAlpha(255);
    text.setTypeface(sansBold);
    text.setTextSize(sp(13));
    text.setColor(ink);
    float stageLeft = marginX + dp(18);
    CharSequence fittedStage = TextUtils.ellipsize(stage, text, Math.max(dp(20), width - marginX - stageLeft), TextUtils.TruncateAt.END);
    canvas.drawText(fittedStage.toString(), stageLeft, y, text);
    y += dp(18);
    drawProgress(canvas, marginX, y, width - marginX * 2f, time);

    float terminalTop = y + dp(24);
    float terminalBottom = height - marginY - dp(8);
    if (terminalBottom - terminalTop < dp(104)) terminalTop = Math.max(y + dp(10), terminalBottom - dp(104));
    if (terminalBottom > terminalTop + dp(40)) drawTerminal(canvas, marginX, terminalTop, width - marginX, terminalBottom, elapsed, time);
  }

  private void drawProgress(Canvas canvas, float left, float y, float width, float time) {
    float segment = width * 0.3f;
    float position = ((time * 0.36f) % 1f) * Math.max(0, width - segment);
    paint.setStyle(Paint.Style.STROKE);
    paint.setStrokeCap(Paint.Cap.ROUND);
    paint.setStrokeWidth(dp(2));
    paint.setColor(Color.rgb(222, 220, 214));
    canvas.drawLine(left, y, left + width, y, paint);
    paint.setColor(accent);
    canvas.drawLine(left + position, y, left + position + segment, y, paint);
    paint.setStrokeCap(Paint.Cap.BUTT);
    paint.setStyle(Paint.Style.FILL);
  }

  private void drawTerminal(Canvas canvas, float left, float top, float right, float bottom, float elapsed, float time) {
    if (right - left < dp(120) || bottom - top < dp(60)) return;
    float radius = dp(16);
    paint.setStyle(Paint.Style.FILL);
    paint.setColor(Color.rgb(233, 231, 225));
    canvas.drawRoundRect(left + dp(2), top + dp(5), right + dp(2), bottom + dp(5), radius, radius, paint);
    paint.setColor(card);
    canvas.drawRoundRect(left, top, right, bottom, radius, radius, paint);
    paint.setStyle(Paint.Style.STROKE);
    paint.setStrokeWidth(dp(1));
    paint.setColor(hairline);
    canvas.drawRoundRect(left, top, right, bottom, radius, radius, paint);
    paint.setStyle(Paint.Style.FILL);

    float headerCenter = top + dp(21);
    paint.setColor(Color.rgb(208, 206, 200));
    canvas.drawCircle(left + dp(22), headerCenter, dp(3.2f), paint);
    paint.setColor(Color.rgb(224, 222, 216));
    canvas.drawCircle(left + dp(34), headerCenter, dp(3.2f), paint);
    paint.setColor(Color.rgb(236, 234, 228));
    canvas.drawCircle(left + dp(46), headerCenter, dp(3.2f), paint);

    text.setTypeface(monospace);
    text.setTextSize(sp(11));
    text.setLetterSpacing(0f);
    text.setColor(muted);
    text.setTextAlign(Paint.Align.LEFT);
    canvas.drawText("startup.log", left + dp(62), headerCenter + dp(4), text);

    float livePulse = 0.35f + 0.65f * (float) (0.5 + 0.5 * Math.sin(time * 5.2f));
    text.setTypeface(monospaceBold);
    text.setTextSize(sp(9.5f));
    text.setLetterSpacing(0.14f);
    text.setColor(muted);
    text.setTextAlign(Paint.Align.RIGHT);
    canvas.drawText("LIVE", right - dp(20), headerCenter + dp(3.5f), text);
    float liveX = right - dp(20) - text.measureText("LIVE") - dp(10);
    paint.setColor(accent);
    paint.setAlpha((int) (255 * livePulse));
    canvas.drawCircle(liveX, headerCenter, dp(3), paint);
    paint.setAlpha(255);

    paint.setColor(Color.rgb(232, 230, 224));
    canvas.drawRect(left + dp(1), top + dp(40), right - dp(1), top + dp(41), paint);

    float footerHeight = dp(28);
    float bodyTop = top + dp(46);
    float bodyBottom = bottom - footerHeight;
    float lineHeight = dp(21);
    int maxLines = Math.max(1, (int) ((bodyBottom - bodyTop) / lineHeight));
    float gutterX = left + dp(46);
    paint.setColor(Color.rgb(238, 236, 230));
    canvas.drawRect(gutterX, bodyTop, gutterX + dp(1), bodyBottom, paint);

    int count = logs.size();
    int skip = Math.max(0, count - maxLines);
    int index = 0;
    Iterator<LogLine> iterator = logs.iterator();
    while (iterator.hasNext()) {
      LogLine line = iterator.next();
      if (index++ < skip) continue;
      int shown = index - skip - 1;
      float lineY = bodyTop + dp(15) + shown * lineHeight;
      int lineNumber = skip + shown + 1;
      text.setTypeface(monospace);
      text.setTextSize(sp(10));
      text.setColor(Color.rgb(178, 181, 187));
      text.setTextAlign(Paint.Align.RIGHT);
      canvas.drawText(String.format(Locale.US, "%02d", lineNumber), gutterX - dp(10), lineY, text);

      boolean isError = line.text.contains("失败") || line.text.contains("错误") || line.text.toLowerCase(Locale.ROOT).contains("error") || line.text.toLowerCase(Locale.ROOT).contains("failed");
      text.setTypeface(line.stage ? monospaceBold : monospace);
      text.setTextSize(sp(11.5f));
      text.setColor(isError ? errorColor : line.stage ? ink : Color.rgb(76, 82, 90));
      text.setTextAlign(Paint.Align.LEFT);
      float textX = gutterX + dp(12);
      float maxTextWidth = Math.max(dp(20), right - textX - dp(18));
      CharSequence fitted = TextUtils.ellipsize(line.text, text, maxTextWidth, TextUtils.TruncateAt.END);
      canvas.drawText(fitted.toString(), textX, lineY, text);
      if (index == count && (time * 2f) % 1f < 0.55f) {
        float cursorX = Math.min(textX + text.measureText(fitted.toString()) + dp(3), right - dp(12));
        paint.setColor(accent);
        canvas.drawRect(cursorX, lineY - sp(11), cursorX + dp(7), lineY + dp(3), paint);
      }
    }
    if (count == 0) {
      text.setTypeface(monospace);
      text.setTextSize(sp(11.5f));
      text.setColor(faint);
      text.setTextAlign(Paint.Align.LEFT);
      canvas.drawText("等待启动日志…", gutterX + dp(12), bodyTop + dp(15), text);
    }

    paint.setColor(Color.rgb(232, 230, 224));
    canvas.drawRect(left + dp(1), bottom - footerHeight, right - dp(1), bottom - footerHeight + dp(1), paint);
    text.setTypeface(monospace);
    text.setTextSize(sp(9.5f));
    text.setLetterSpacing(0.08f);
    text.setColor(faint);
    text.setTextAlign(Paint.Align.LEFT);
    canvas.drawText("STDOUT / STDERR", left + dp(18), bottom - footerHeight / 2f + dp(3.5f), text);
    text.setLetterSpacing(0f);
    text.setTextSize(sp(10));
    text.setColor(muted);
    text.setTextAlign(Paint.Align.RIGHT);
    canvas.drawText(formatElapsed(elapsed), right - dp(18), bottom - footerHeight / 2f + dp(3.5f), text);
  }

  private String formatElapsed(float seconds) {
    int total = Math.max(0, (int) seconds);
    return String.format(Locale.US, "%02d:%02d", total / 60, total % 60);
  }
}
