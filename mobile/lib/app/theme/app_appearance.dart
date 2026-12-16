import 'package:material_ui/material_ui.dart';

/// 整套外观材质，对应 Web 设计系统 `registry.ts` 的 material 字段。
enum AppThemeMaterial {
  classic('经典'),
  pearl('珍珠'),
  frosted('雾面'),
  satin('缎面');

  const AppThemeMaterial(this.label);

  final String label;
}

/// 四套同名整套外观，顺序与 Web `registry.ts` 一致。
///
/// 每一套都自带画布、表面、文字、控件、图表与字号层级，
/// 而不是只替换一个强调色；参考 `web/src/design-system/themes/presets.css`。
enum AppThemeAppearance {
  classic(
    id: 'classic',
    label: '经典外观',
    description: '暖白与墨青，配以杏金色细节',
    material: AppThemeMaterial.classic,
  ),
  pearlLilac(
    id: 'pearl-lilac',
    label: '珍珠灰紫',
    description: '柔和灰紫与克制的珍珠高光',
    material: AppThemeMaterial.pearl,
  ),
  mistBlue(
    id: 'mist-blue',
    label: '雾银蓝',
    description: '清晰的蓝灰层次与轻雾表面',
    material: AppThemeMaterial.frosted,
  ),
  smokyRose(
    id: 'smoky-rose',
    label: '暖银烟玫瑰',
    description: '温暖银灰与低饱和玫瑰色',
    material: AppThemeMaterial.satin,
  );

  const AppThemeAppearance({
    required this.id,
    required this.label,
    required this.description,
    required this.material,
  });

  final String id;
  final String label;
  final String description;
  final AppThemeMaterial material;

  /// 读取旧版或未知标识时回落到经典外观，避免既有用户被打断。
  static AppThemeAppearance fromId(String? id) {
    final normalized = (id ?? '').trim().toLowerCase();
    return switch (normalized) {
      'pearl-lilac' || 'pearl_lilac' || 'pearl' => pearlLilac,
      'mist-blue' || 'mist_blue' || 'frosted' || 'mist' => mistBlue,
      'smoky-rose' || 'smoky_rose' || 'satin' => smokyRose,
      _ => classic,
    };
  }

  /// 该外观在指定明暗方案下的完整令牌。
  AppAppearanceTokens tokens(Brightness brightness) {
    final isDark = brightness == Brightness.dark;
    return switch (this) {
      AppThemeAppearance.classic => isDark ? _classicDark : _classicLight,
      AppThemeAppearance.pearlLilac => isDark ? _pearlDark : _pearlLight,
      AppThemeAppearance.mistBlue => isDark ? _mistDark : _mistLight,
      AppThemeAppearance.smokyRose => isDark ? _roseDark : _roseLight,
    };
  }

  /// 外观面板的小色样：画布、表面、强调色。
  List<Color> swatch(Brightness brightness) {
    final value = tokens(brightness);
    return <Color>[value.canvas, value.surface, value.action];
  }

  Color accentColor(Brightness brightness) => tokens(brightness).action;

  double get cardRadius => switch (material) {
    AppThemeMaterial.classic => 16,
    AppThemeMaterial.pearl => 18,
    AppThemeMaterial.frosted => 16,
    AppThemeMaterial.satin => 16,
  };

  double get dialogRadius => switch (material) {
    AppThemeMaterial.classic => 20,
    AppThemeMaterial.pearl => 22,
    AppThemeMaterial.frosted => 20,
    AppThemeMaterial.satin => 20,
  };

  /// 字号层级：四套外观各有自己的标题节奏，正文尺寸保持一致以保障可读性。
  AppAppearanceTypeScale get typeScale => switch (this) {
    AppThemeAppearance.classic => const AppAppearanceTypeScale(
      displaySize: 34,
      headlineMediumSize: 27,
      headlineSmallSize: 23,
      titleLargeSize: 21,
      displayLetterSpacing: 0,
      headingLetterSpacing: 0,
      headingWeight: FontWeight.w700,
    ),
    AppThemeAppearance.pearlLilac => const AppAppearanceTypeScale(
      displaySize: 35,
      headlineMediumSize: 28,
      headlineSmallSize: 24,
      titleLargeSize: 22,
      displayLetterSpacing: 0.1,
      headingLetterSpacing: 0.1,
      headingWeight: FontWeight.w700,
    ),
    AppThemeAppearance.mistBlue => const AppAppearanceTypeScale(
      displaySize: 32,
      headlineMediumSize: 26,
      headlineSmallSize: 22,
      titleLargeSize: 20,
      displayLetterSpacing: -0.4,
      headingLetterSpacing: -0.2,
      headingWeight: FontWeight.w700,
    ),
    AppThemeAppearance.smokyRose => const AppAppearanceTypeScale(
      displaySize: 34,
      headlineMediumSize: 27,
      headlineSmallSize: 23,
      titleLargeSize: 21,
      displayLetterSpacing: 0.2,
      headingLetterSpacing: 0.2,
      headingWeight: FontWeight.w600,
    ),
  };
}

/// 一套外观在某个明暗方案下的完整颜色令牌。
class AppAppearanceTokens {
  const AppAppearanceTokens({
    required this.canvas,
    required this.surface,
    required this.surfaceSubtle,
    required this.surfaceRaised,
    required this.surfaceOverlay,
    required this.surfaceField,
    required this.text,
    required this.textSecondary,
    required this.textPlaceholder,
    required this.textDisabled,
    required this.textOnAction,
    required this.line,
    required this.lineSubtle,
    required this.controlLine,
    required this.divider,
    required this.focusRing,
    required this.action,
    required this.actionHover,
    required this.actionPressed,
    required this.actionSubtle,
    required this.selection,
    required this.selectionText,
    required this.successText,
    required this.successSurface,
    required this.warningText,
    required this.warningSurface,
    required this.errorText,
    required this.errorSurface,
    required this.infoText,
    required this.infoSurface,
    required this.transfer,
    required this.neutral,
    required this.flowStart,
    required this.flowEnd,
    required this.flowHighlight,
    required this.flowIncome,
    required this.flowExpense,
    required this.seriesIncome,
    required this.seriesExpense,
    required this.series1,
    required this.series2,
    required this.series3,
    required this.series4,
    required this.series5,
    required this.series6,
    required this.chartGrid,
    required this.chartAxis,
    required this.chartTooltipText,
    required this.highlight,
    required this.scrollThumb,
  });

  final Color canvas;
  final Color surface;
  final Color surfaceSubtle;
  final Color surfaceRaised;
  final Color surfaceOverlay;
  final Color surfaceField;
  final Color text;
  final Color textSecondary;
  final Color textPlaceholder;
  final Color textDisabled;
  final Color textOnAction;
  final Color line;
  final Color lineSubtle;
  final Color controlLine;
  final Color divider;
  final Color focusRing;
  final Color action;
  final Color actionHover;
  final Color actionPressed;
  final Color actionSubtle;
  final Color selection;
  final Color selectionText;
  final Color successText;
  final Color successSurface;
  final Color warningText;
  final Color warningSurface;
  final Color errorText;
  final Color errorSurface;
  final Color infoText;
  final Color infoSurface;
  final Color transfer;
  final Color neutral;
  final Color flowStart;
  final Color flowEnd;
  final Color flowHighlight;
  final Color flowIncome;
  final Color flowExpense;
  final Color seriesIncome;
  final Color seriesExpense;
  final Color series1;
  final Color series2;
  final Color series3;
  final Color series4;
  final Color series5;
  final Color series6;
  final Color chartGrid;
  final Color chartAxis;
  final Color chartTooltipText;
  final Color highlight;
  final Color scrollThumb;

  /// 正文与画布的对比度，用来保证四套外观都保持可读。
  double get bodyContrast => contrastBetween(text, canvas);

  /// WCAG 对比度。
  static double contrastBetween(Color a, Color b) {
    final aLum = a.computeLuminance();
    final bLum = b.computeLuminance();
    final lighter = aLum > bLum ? aLum : bLum;
    final darker = aLum > bLum ? bLum : aLum;
    return (lighter + 0.05) / (darker + 0.05);
  }
}

/// 外观对应的字号层级。
class AppAppearanceTypeScale {
  const AppAppearanceTypeScale({
    required this.displaySize,
    required this.headlineMediumSize,
    required this.headlineSmallSize,
    required this.titleLargeSize,
    required this.displayLetterSpacing,
    required this.headingLetterSpacing,
    required this.headingWeight,
  });

  final double displaySize;
  final double headlineMediumSize;
  final double headlineSmallSize;
  final double titleLargeSize;
  final double displayLetterSpacing;
  final double headingLetterSpacing;
  final FontWeight headingWeight;
}

const _classicLight = AppAppearanceTokens(
  canvas: Color(0xFFF5F5F0),
  surface: Color(0xFFFFFFFF),
  surfaceSubtle: Color(0xFFEDF1EC),
  surfaceRaised: Color(0xFFFFFFFF),
  surfaceOverlay: Color(0xFFFFFFFF),
  surfaceField: Color(0xFFF6F8F5),
  text: Color(0xFF192E2B),
  textSecondary: Color(0xFF586966),
  textPlaceholder: Color(0xFF606D68),
  textDisabled: Color(0xFF8F9C97),
  textOnAction: Color(0xFFFFFFFF),
  line: Color(0xFFE0E6DF),
  lineSubtle: Color(0xFFEDF1EC),
  controlLine: Color(0xFF788880),
  divider: Color(0xFFE2E7E1),
  focusRing: Color(0xFF146258),
  action: Color(0xFF146258),
  actionHover: Color(0xFF0D544C),
  actionPressed: Color(0xFF0B453E),
  actionSubtle: Color(0xFFE9F3EE),
  selection: Color(0xFFDCEEE6),
  selectionText: Color(0xFF114F46),
  successText: Color(0xFF226B55),
  successSurface: Color(0xFFE9F5EE),
  warningText: Color(0xFF865718),
  warningSurface: Color(0xFFFBF1DF),
  errorText: Color(0xFFB03240),
  errorSurface: Color(0xFFFCECEF),
  infoText: Color(0xFF385F80),
  infoSurface: Color(0xFFEAF1F7),
  transfer: Color(0xFF436287),
  neutral: Color(0xFF586966),
  flowStart: Color(0xFF103732),
  flowEnd: Color(0xFF1E564C),
  flowHighlight: Color(0xFFF3D49B),
  flowIncome: Color(0xFFAFE9CF),
  flowExpense: Color(0xFFFFC6AC),
  seriesIncome: Color(0xFF29816B),
  seriesExpense: Color(0xFFC46147),
  series1: Color(0xFF207365),
  series2: Color(0xFFB77E37),
  series3: Color(0xFF637DA1),
  series4: Color(0xFFB15952),
  series5: Color(0xFF81648D),
  series6: Color(0xFF788371),
  chartGrid: Color(0xFFE0E6DF),
  chartAxis: Color(0xFF586966),
  chartTooltipText: Color(0xFF192E2B),
  highlight: Color.fromRGBO(255, 255, 255, 0.72),
  scrollThumb: Color(0xFFB6C5BD),
);

const _classicDark = AppAppearanceTokens(
  canvas: Color(0xFF101817),
  surface: Color(0xFF1B2624),
  surfaceSubtle: Color(0xFF253330),
  surfaceRaised: Color(0xFF2A3835),
  surfaceOverlay: Color(0xFF1B2624),
  surfaceField: Color(0xFF253330),
  text: Color(0xFFEDF5EF),
  textSecondary: Color(0xFFA9BCB6),
  textPlaceholder: Color(0xFFA4B6B2),
  textDisabled: Color(0xFF768580),
  textOnAction: Color(0xFF0B302B),
  line: Color(0xFF34443F),
  lineSubtle: Color(0xFF293833),
  controlLine: Color(0xFF7D918A),
  divider: Color(0xFF31423E),
  focusRing: Color(0xFF89D5BF),
  action: Color(0xFF89D5BF),
  actionHover: Color(0xFFA2E5D1),
  actionPressed: Color(0xFF72C4AC),
  actionSubtle: Color(0xFF223E37),
  selection: Color(0xFF274B43),
  selectionText: Color(0xFFD6F9EC),
  successText: Color(0xFF8DD6B6),
  successSurface: Color(0xFF183A2E),
  warningText: Color(0xFFE9C183),
  warningSurface: Color(0xFF3B3022),
  errorText: Color(0xFFFF98A3),
  errorSurface: Color(0xFF42252D),
  infoText: Color(0xFF9DC8ED),
  infoSurface: Color(0xFF223746),
  transfer: Color(0xFFA6C5ED),
  neutral: Color(0xFFA9BCB6),
  flowStart: Color(0xFF193831),
  flowEnd: Color(0xFF21483F),
  flowHighlight: Color(0xFFF0C990),
  flowIncome: Color(0xFFAFE9CF),
  flowExpense: Color(0xFFFFC6AC),
  seriesIncome: Color(0xFF88D8B8),
  seriesExpense: Color(0xFFF6A28B),
  series1: Color(0xFF82CDB8),
  series2: Color(0xFFEFC27F),
  series3: Color(0xFFA4C4E8),
  series4: Color(0xFFF39D95),
  series5: Color(0xFFCCB4DE),
  series6: Color(0xFFA7B69F),
  chartGrid: Color(0xFF34443F),
  chartAxis: Color(0xFFA9BCB6),
  chartTooltipText: Color(0xFFEDF5EF),
  highlight: Color.fromRGBO(238, 243, 250, 0.1),
  scrollThumb: Color(0xFF4C6359),
);

const _pearlLight = AppAppearanceTokens(
  canvas: Color(0xFFF3F1F6),
  surface: Color(0xFFFDFCFE),
  surfaceSubtle: Color(0xFFF5F2F8),
  surfaceRaised: Color(0xFFFFFFFF),
  surfaceOverlay: Color(0xFFFDFCFE),
  surfaceField: Color(0xFFF5F2F8),
  text: Color(0xFF302D38),
  textSecondary: Color(0xFF746A80),
  textPlaceholder: Color(0xFF73677F),
  textDisabled: Color(0xFFA199AD),
  textOnAction: Color(0xFFFFFFFF),
  line: Color(0xFFE4DEEB),
  lineSubtle: Color(0xFFE8E2EE),
  controlLine: Color(0xFF8B8198),
  divider: Color(0xFFE4DEEB),
  focusRing: Color(0xFF654F83),
  action: Color(0xFF654F83),
  actionHover: Color(0xFF564170),
  actionPressed: Color(0xFF47345F),
  actionSubtle: Color(0xFFEEE8F5),
  selection: Color(0xFFEAE2F4),
  selectionText: Color(0xFF553D70),
  successText: Color(0xFF655478),
  successSurface: Color(0xFFEEE8F5),
  warningText: Color(0xFF80521F),
  warningSurface: Color(0xFFFBF0DF),
  errorText: Color(0xFFA23F52),
  errorSurface: Color(0xFFFAEDF0),
  infoText: Color(0xFF486483),
  infoSurface: Color(0xFFE9F0F8),
  transfer: Color(0xFF486483),
  neutral: Color(0xFF746A80),
  flowStart: Color(0xFF322844),
  flowEnd: Color(0xFF5C466D),
  flowHighlight: Color(0xFFF3D6B8),
  flowIncome: Color(0xFFD9D1FF),
  flowExpense: Color(0xFFFFC4C8),
  seriesIncome: Color(0xFF584E87),
  seriesExpense: Color(0xFF9F4757),
  series1: Color(0xFF745697),
  series2: Color(0xFF486E92),
  series3: Color(0xFFB97448),
  series4: Color(0xFFA45878),
  series5: Color(0xFF6768A4),
  series6: Color(0xFF827B8A),
  chartGrid: Color(0xFFE4DEEB),
  chartAxis: Color(0xFF746A80),
  chartTooltipText: Color(0xFFF7F2FC),
  highlight: Color.fromRGBO(255, 255, 255, 0.68),
  scrollThumb: Color(0xFFB3A7C2),
);

const _pearlDark = AppAppearanceTokens(
  canvas: Color(0xFF17151D),
  surface: Color(0xFF211E29),
  surfaceSubtle: Color(0xFF28232F),
  surfaceRaised: Color(0xFF2E2838),
  surfaceOverlay: Color(0xFF282330),
  surfaceField: Color(0xFF28232F),
  text: Color(0xFFF2EFF7),
  textSecondary: Color(0xFFB5AEC2),
  textPlaceholder: Color(0xFFB3A8C2),
  textDisabled: Color(0xFF776C87),
  textOnAction: Color(0xFF211A2C),
  line: Color(0xFF3B3449),
  lineSubtle: Color(0xFF342D40),
  controlLine: Color(0xFF81788F),
  divider: Color(0xFF3B3449),
  focusRing: Color(0xFFCDB6ED),
  action: Color(0xFFCDB6ED),
  actionHover: Color(0xFFDAC7F4),
  actionPressed: Color(0xFFBFA6E2),
  actionSubtle: Color(0xFF352A44),
  selection: Color(0xFF493959),
  selectionText: Color(0xFFF5ECFF),
  successText: Color(0xFFC5B5DC),
  successSurface: Color(0xFF30283D),
  warningText: Color(0xFFE6C298),
  warningSurface: Color(0xFF392D23),
  errorText: Color(0xFFF1A9BA),
  errorSurface: Color(0xFF3C2531),
  infoText: Color(0xFFB3C9E4),
  infoSurface: Color(0xFF253142),
  transfer: Color(0xFFB3C9E4),
  neutral: Color(0xFFB5AEC2),
  flowStart: Color(0xFF30253E),
  flowEnd: Color(0xFF4A365C),
  flowHighlight: Color(0xFFF2D0AA),
  flowIncome: Color(0xFFD9D1FF),
  flowExpense: Color(0xFFFFC4C8),
  seriesIncome: Color(0xFFC6BAF7),
  seriesExpense: Color(0xFFF3A1AC),
  series1: Color(0xFFCEB4F4),
  series2: Color(0xFF9FC5E7),
  series3: Color(0xFFEBB78C),
  series4: Color(0xFFEEA3BD),
  series5: Color(0xFFA8ACEF),
  series6: Color(0xFFB4ACBC),
  chartGrid: Color(0xFF3B3449),
  chartAxis: Color(0xFFB5AEC2),
  chartTooltipText: Color(0xFFF2EFF7),
  highlight: Color.fromRGBO(226, 216, 241, 0.11),
  scrollThumb: Color(0xFF72617F),
);

const _mistLight = AppAppearanceTokens(
  canvas: Color(0xFFF1F4F8),
  surface: Color(0xFFFCFDFE),
  surfaceSubtle: Color(0xFFF2F5FA),
  surfaceRaised: Color(0xFFFFFFFF),
  surfaceOverlay: Color(0xFFFCFDFE),
  surfaceField: Color(0xFFF2F5FA),
  text: Color(0xFF263141),
  textSecondary: Color(0xFF617084),
  textPlaceholder: Color(0xFF606E83),
  textDisabled: Color(0xFF929FAF),
  textOnAction: Color(0xFFFFFFFF),
  line: Color(0xFFDEE6EF),
  lineSubtle: Color(0xFFE0E7F0),
  controlLine: Color(0xFF7D8B9D),
  divider: Color(0xFFDEE6EF),
  focusRing: Color(0xFF355E89),
  action: Color(0xFF355E89),
  actionHover: Color(0xFF2C5078),
  actionPressed: Color(0xFF203F62),
  actionSubtle: Color(0xFFE8EFF8),
  selection: Color(0xFFE0ECF8),
  selectionText: Color(0xFF234A74),
  successText: Color(0xFF53677F),
  successSurface: Color(0xFFE8EFF7),
  warningText: Color(0xFF83531F),
  warningSurface: Color(0xFFFBF0DF),
  errorText: Color(0xFFA34252),
  errorSurface: Color(0xFFFAEDEF),
  infoText: Color(0xFF3D618B),
  infoSurface: Color(0xFFE7EFF9),
  transfer: Color(0xFF3D618B),
  neutral: Color(0xFF617084),
  flowStart: Color(0xFF162F4B),
  flowEnd: Color(0xFF34567D),
  flowHighlight: Color(0xFFFFDA98),
  flowIncome: Color(0xFFB8DCFF),
  flowExpense: Color(0xFFFFC7B0),
  seriesIncome: Color(0xFF305F88),
  seriesExpense: Color(0xFFA34645),
  series1: Color(0xFF3B6794),
  series2: Color(0xFFB77B43),
  series3: Color(0xFF745F98),
  series4: Color(0xFFAF5764),
  series5: Color(0xFF507F90),
  series6: Color(0xFF777984),
  chartGrid: Color(0xFFDEE6EF),
  chartAxis: Color(0xFF617084),
  chartTooltipText: Color(0xFFF1F5FC),
  highlight: Color.fromRGBO(255, 255, 255, 0.7),
  scrollThumb: Color(0xFF9BADC5),
);

const _mistDark = AppAppearanceTokens(
  canvas: Color(0xFF141922),
  surface: Color(0xFF1D2531),
  surfaceSubtle: Color(0xFF242D3B),
  surfaceRaised: Color(0xFF2A3545),
  surfaceOverlay: Color(0xFF242E3D),
  surfaceField: Color(0xFF242D3B),
  text: Color(0xFFEEF3FA),
  textSecondary: Color(0xFFB0BED0),
  textPlaceholder: Color(0xFFAEBED2),
  textDisabled: Color(0xFF71829A),
  textOnAction: Color(0xFF192637),
  line: Color(0xFF324154),
  lineSubtle: Color(0xFF2D3B4E),
  controlLine: Color(0xFF748AA7),
  divider: Color(0xFF324154),
  focusRing: Color(0xFFA4CBF3),
  action: Color(0xFFA4CBF3),
  actionHover: Color(0xFFBAD9F8),
  actionPressed: Color(0xFF8AB8E7),
  actionSubtle: Color(0xFF2A3B53),
  selection: Color(0xFF304966),
  selectionText: Color(0xFFE1F0FF),
  successText: Color(0xFFB1C3DC),
  successSurface: Color(0xFF293546),
  warningText: Color(0xFFE3C194),
  warningSurface: Color(0xFF382F24),
  errorText: Color(0xFFF0ADBB),
  errorSurface: Color(0xFF3A2935),
  infoText: Color(0xFFB4CFEE),
  infoSurface: Color(0xFF25374D),
  transfer: Color(0xFFB4CFEE),
  neutral: Color(0xFFB0BED0),
  flowStart: Color(0xFF192F47),
  flowEnd: Color(0xFF294868),
  flowHighlight: Color(0xFFF3CD92),
  flowIncome: Color(0xFFB8DCFF),
  flowExpense: Color(0xFFFFC7B0),
  seriesIncome: Color(0xFFA8CFFF),
  seriesExpense: Color(0xFFF8A79C),
  series1: Color(0xFF91C2F0),
  series2: Color(0xFFECB677),
  series3: Color(0xFFC3AFEC),
  series4: Color(0xFFF19EAE),
  series5: Color(0xFF9CD2DF),
  series6: Color(0xFFB4BFCD),
  chartGrid: Color(0xFF324154),
  chartAxis: Color(0xFFB0BED0),
  chartTooltipText: Color(0xFFEEF3FA),
  highlight: Color.fromRGBO(213, 229, 250, 0.11),
  scrollThumb: Color(0xFF586E8D),
);

const _roseLight = AppAppearanceTokens(
  canvas: Color(0xFFF6F2F0),
  surface: Color(0xFFFFFCFB),
  surfaceSubtle: Color(0xFFF8F3F3),
  surfaceRaised: Color(0xFFFFFFFF),
  surfaceOverlay: Color(0xFFFFFCFB),
  surfaceField: Color(0xFFF8F3F3),
  text: Color(0xFF382F33),
  textSecondary: Color(0xFF75676F),
  textPlaceholder: Color(0xFF796972),
  textDisabled: Color(0xFFA2969E),
  textOnAction: Color(0xFFFFFFFF),
  line: Color(0xFFEAE0DF),
  lineSubtle: Color(0xFFECDFE4),
  controlLine: Color(0xFF9C8691),
  divider: Color(0xFFEAE0DF),
  focusRing: Color(0xFF89485E),
  action: Color(0xFF89485E),
  actionHover: Color(0xFF753A50),
  actionPressed: Color(0xFF642E42),
  actionSubtle: Color(0xFFF4E9EE),
  selection: Color(0xFFF6E3E6),
  selectionText: Color(0xFF71354B),
  successText: Color(0xFF6D5E7C),
  successSurface: Color(0xFFF0EAF5),
  warningText: Color(0xFF825222),
  warningSurface: Color(0xFFFBEFDF),
  errorText: Color(0xFFA23F4D),
  errorSurface: Color(0xFFFAECEE),
  infoText: Color(0xFF536881),
  infoSurface: Color(0xFFECF0F6),
  transfer: Color(0xFF536881),
  neutral: Color(0xFF75676F),
  flowStart: Color(0xFF472637),
  flowEnd: Color(0xFF714155),
  flowHighlight: Color(0xFFFFDAAF),
  flowIncome: Color(0xFFDFD5FF),
  flowExpense: Color(0xFFFFCCB4),
  seriesIncome: Color(0xFF685583),
  seriesExpense: Color(0xFFA44539),
  series1: Color(0xFF965466),
  series2: Color(0xFF546A90),
  series3: Color(0xFFB97A47),
  series4: Color(0xFF7C5E92),
  series5: Color(0xFFB74D46),
  series6: Color(0xFF816F68),
  chartGrid: Color(0xFFEAE0DF),
  chartAxis: Color(0xFF75676F),
  chartTooltipText: Color(0xFFFBF1F5),
  highlight: Color.fromRGBO(255, 247, 251, 0.72),
  scrollThumb: Color(0xFFB99EAC),
);

const _roseDark = AppAppearanceTokens(
  canvas: Color(0xFF1C171A),
  surface: Color(0xFF292126),
  surfaceSubtle: Color(0xFF30262D),
  surfaceRaised: Color(0xFF392C35),
  surfaceOverlay: Color(0xFF31262E),
  surfaceField: Color(0xFF30262D),
  text: Color(0xFFF8EFF2),
  textSecondary: Color(0xFFC3AFB8),
  textPlaceholder: Color(0xFFC1ACB8),
  textDisabled: Color(0xFF89737F),
  textOnAction: Color(0xFF2D1C25),
  line: Color(0xFF473540),
  lineSubtle: Color(0xFF3E3039),
  controlLine: Color(0xFF957A88),
  divider: Color(0xFF473540),
  focusRing: Color(0xFFF1AFBF),
  action: Color(0xFFF1AFBF),
  actionHover: Color(0xFFFAC3D0),
  actionPressed: Color(0xFFE39BAD),
  actionSubtle: Color(0xFF432C3A),
  selection: Color(0xFF583542),
  selectionText: Color(0xFFFFEBED),
  successText: Color(0xFFCBB7DD),
  successSurface: Color(0xFF34293E),
  warningText: Color(0xFFE7C39A),
  warningSurface: Color(0xFF3D2E24),
  errorText: Color(0xFFF2ACB7),
  errorSurface: Color(0xFF422831),
  infoText: Color(0xFFB8CCE7),
  infoSurface: Color(0xFF293242),
  transfer: Color(0xFFB8CCE7),
  neutral: Color(0xFFC3AFB8),
  flowStart: Color(0xFF3E2430),
  flowEnd: Color(0xFF5B3546),
  flowHighlight: Color(0xFFFBD0A5),
  flowIncome: Color(0xFFDFD5FF),
  flowExpense: Color(0xFFFFCCB4),
  seriesIncome: Color(0xFFD4B8EF),
  seriesExpense: Color(0xFFFCB59E),
  series1: Color(0xFFF5ABBD),
  series2: Color(0xFFA6C2EA),
  series3: Color(0xFFF0BD85),
  series4: Color(0xFFCBA7E9),
  series5: Color(0xFFF8998B),
  series6: Color(0xFFBDAEA4),
  chartGrid: Color(0xFF473540),
  chartAxis: Color(0xFFC3AFB8),
  chartTooltipText: Color(0xFFF8EFF2),
  highlight: Color.fromRGBO(247, 220, 234, 0.1),
  scrollThumb: Color(0xFF876475),
);
