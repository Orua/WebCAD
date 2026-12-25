import './navigation-actions.css';

export function mountNavigationActions(panel, navigation, {report, animate}) {
  const row = document.createElement('div');
  row.className = 'viewport-e-nav-actions';
  const items = [
    ['上个视角', () => navigation.previous({animate: animate()})],
    ['下个视角', () => navigation.next({animate: animate()})],
    ['聚焦选中', () => navigation.focus()],
    ['局部放大', () => navigation.focus({zoom: 1.8})],
    ['设旋转中心', () => navigation.pivot()],
    ['临时隔离', () => navigation.display('selectedOnly')],
    ['显示全部', () => navigation.display('normal')],
  ];
  for (const [label, command] of items) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', () => void report(async () => {
      if ((await command())?.status === 'unavailable') throw new Error('没有更多观察视角');
    }));
    row.append(button);
  }
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = navigation.read().zoomToCursor;
  box.addEventListener('change', () => navigation.zoomToCursor(box.checked));
  const option = document.createElement('label');
  option.append(box, '以鼠标为缩放中心');
  panel.append(row, option);
}
