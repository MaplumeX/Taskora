import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { SomedayMarkContext } from './somedayMark';
import { TaskCheckbox } from './TaskCheckbox';

describe('TaskCheckbox', () => {
  it('should render unchecked state', () => {
    render(<TaskCheckbox checked={false} onToggle={() => {}} />);

    const checkbox = screen.getByRole('checkbox');
    expect(checkbox).toHaveAttribute('aria-checked', 'false');
  });

  it('draws a dashed border for an unchecked Someday task', () => {
    render(<TaskCheckbox checked={false} someday onToggle={() => {}} />);

    expect(screen.getByRole('checkbox')).toHaveClass('border-dashed');
  });

  it('drops the dashed border once a Someday task is checked', () => {
    render(<TaskCheckbox checked={true} someday onToggle={() => {}} />);

    expect(screen.getByRole('checkbox')).not.toHaveClass('border-dashed');
  });

  it('skips the dashed border where the Someday mark is turned off', () => {
    render(
      <SomedayMarkContext.Provider value={false}>
        <TaskCheckbox checked={false} someday onToggle={() => {}} />
      </SomedayMarkContext.Provider>,
    );

    expect(screen.getByRole('checkbox')).not.toHaveClass('border-dashed');
  });

  it('should render checked state', () => {
    render(<TaskCheckbox checked={true} onToggle={() => {}} />);

    const checkbox = screen.getByRole('checkbox');
    expect(checkbox).toHaveAttribute('aria-checked', 'true');
  });

  it('should call onToggle when clicked', () => {
    const onToggle = vi.fn();
    render(<TaskCheckbox checked={false} onToggle={onToggle} />);

    const checkbox = screen.getByRole('checkbox');
    fireEvent.click(checkbox);

    expect(onToggle).toHaveBeenCalledOnce();
  });

  it('should be disabled and not call onToggle when disabled', () => {
    const onToggle = vi.fn();
    render(<TaskCheckbox checked={false} onToggle={onToggle} disabled />);

    const checkbox = screen.getByRole('checkbox');
    expect(checkbox).toBeDisabled();

    fireEvent.click(checkbox);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('cancelled 态渲染 X 图标（lucide x）且可点击撤销', () => {
    const onToggle = vi.fn();
    render(<TaskCheckbox checked={false} cancelled onToggle={onToggle} />);

    const checkbox = screen.getByRole('checkbox');
    expect(checkbox).toHaveAttribute('aria-label', 'Uncancel Task');
    expect(checkbox.querySelector('svg')).toHaveClass('lucide-x');

    fireEvent.click(checkbox);
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it('locked 态渲染锁图标且禁止点击完成，提示阻塞原因', () => {
    const onToggle = vi.fn();
    render(
      <TaskCheckbox
        checked={false}
        locked
        lockedReason="Blocked by Design spec"
        onToggle={onToggle}
      />,
    );

    const checkbox = screen.getByRole('checkbox');
    expect(checkbox).toHaveAttribute('aria-disabled', 'true');
    expect(checkbox).toHaveAttribute('data-locked', 'true');
    expect(checkbox).toHaveAttribute('aria-label', 'Blocked by Design spec');
    expect(checkbox.querySelector('svg')).toHaveClass('lucide-lock');

    fireEvent.click(checkbox);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('已完成的任务即使带 locked 标记仍可点击撤销完成', () => {
    const onToggle = vi.fn();
    render(<TaskCheckbox checked={true} locked onToggle={onToggle} />);

    const checkbox = screen.getByRole('checkbox');
    expect(checkbox).not.toHaveAttribute('data-locked');

    fireEvent.click(checkbox);
    expect(onToggle).toHaveBeenCalledOnce();
  });
});
