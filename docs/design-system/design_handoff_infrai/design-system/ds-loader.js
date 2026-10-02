// Carrega os componentes .jsx do design system em window.DS (requer React e Babel antes deste script).
(function () {
  var base = document.currentScript.src.replace(/ds-loader\.js.*$/, '');
  var files = ['brand/Logo', 'actions/Button', 'actions/IconButton', 'forms/Input', 'forms/Select', 'forms/Checkbox', 'forms/Radio', 'forms/Switch',
    'display/Card', 'display/Badge', 'display/Tag', 'display/CodeBlock', 'navigation/Tabs', 'navigation/Stepper', 'feedback/Dialog', 'feedback/Toast', 'feedback/Tooltip'];
  var DS = {};
  files.forEach(function (f) {
    var x = new XMLHttpRequest();
    x.open('GET', base + 'components/' + f + '.jsx', false);
    x.send();
    var src = x.responseText.replace(/^import .*$/gm, '');
    var names = [];
    src = src.replace(/export function (\w+)/g, function (_, n) { names.push(n); return 'function ' + n; });
    var code = Babel.transform(src, { presets: ['react'] }).code;
    var mod = new Function('React', code + '\nreturn {' + names.join(',') + '};')(React);
    Object.assign(DS, mod);
  });
  window.DS = DS;
  window.InfrAIDS = DS;
})();
