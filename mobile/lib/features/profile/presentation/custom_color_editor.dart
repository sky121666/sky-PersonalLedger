import 'package:material_ui/material_ui.dart';

String _hex(Color color) =>
    '#${(color.toARGB32() & 0xffffff).toRadixString(16).padLeft(6, '0').toUpperCase()}';

class CustomColorEditor extends StatefulWidget {
  const CustomColorEditor({
    super.key,
    required this.label,
    required this.initial,
    required this.preview,
  });

  final String label;
  final Color initial;
  final Widget Function(Color) preview;

  @override
  State<CustomColorEditor> createState() => _CustomColorEditorState();
}

class _CustomColorEditorState extends State<CustomColorEditor> {
  late Color color = widget.initial;
  late final input = TextEditingController(text: _hex(color));
  bool valid = true;

  @override
  void dispose() {
    input.dispose();
    super.dispose();
  }

  void parse(String text) {
    final value = text.trim();
    setState(() {
      valid = RegExp(r'^#?[0-9a-fA-F]{6}$').hasMatch(value);
      if (valid) {
        color = Color(
          0xff000000 | int.parse(value.replaceFirst('#', ''), radix: 16),
        );
      }
    });
  }

  Widget channel(String label, int shift, Color accent) {
    final rgb = color.toARGB32();
    final value = (rgb >> shift) & 255;
    return Row(
      children: [
        Text(label),
        Expanded(
          child: Semantics(
            label: '$label色',
            child: Slider(
              activeColor: accent,
              max: 255,
              divisions: 255,
              value: value.toDouble(),
              semanticFormatterCallback: (v) => v.round().toString(),
              onChanged: (v) => setState(() {
                color = Color((rgb & ~(255 << shift)) | (v.round() << shift));
                input.text = _hex(color);
                valid = true;
              }),
            ),
          ),
        ),
        SizedBox(
          width: MediaQuery.textScalerOf(context).scale(14) * 2.1,
          child: Text(
            '$value',
            textAlign: TextAlign.end,
            style: Theme.of(context).textTheme.bodyMedium,
          ),
        ),
      ],
    );
  }

  void confirm() {
    if (valid) Navigator.pop(context, color);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SafeArea(
        top: false,
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 16, 20, 12),
          keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  CircleAvatar(radius: 14, backgroundColor: color),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      widget.label,
                      style: theme.textTheme.titleMedium,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              TextField(
                key: const ValueKey('profile-theme-hex'),
                controller: input,
                autocorrect: false,
                textInputAction: TextInputAction.done,
                enableSuggestions: false,
                textCapitalization: TextCapitalization.characters,
                decoration: InputDecoration(
                  labelText: '色值',
                  hintText: '#RRGGBB',
                  errorText: valid ? null : '请输入 #RRGGBB',
                  errorMaxLines: 2,
                  border: const OutlineInputBorder(),
                ),
                onChanged: parse,
                onSubmitted: (_) => confirm(),
              ),
              channel('红', 16, Colors.red),
              channel('绿', 8, Colors.green),
              channel('蓝', 0, Colors.blue),
              widget.preview(color),
              const SizedBox(height: 8),
              Wrap(
                alignment: WrapAlignment.end,
                spacing: 8,
                children: [
                  TextButton(
                    key: const ValueKey('profile-theme-color-cancel'),
                    onPressed: () => Navigator.pop(context),
                    child: const Text('取消'),
                  ),
                  FilledButton(
                    key: const ValueKey('profile-theme-color-confirm'),
                    onPressed: valid ? confirm : null,
                    child: const Text('确定'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
