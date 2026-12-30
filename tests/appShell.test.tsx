import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../src/App';

describe('TaskDock Phase 2 App Shell', () => {
  it('renders the TaskDock shell with workflow navigation and empty Workspaces state by default', () => {
    render(<App />);

    expect(screen.getByText('TaskDock')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Workspaces' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(screen.getByRole('button', { name: 'Account Setup' })).not.toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Workspaces' })).toBeInTheDocument();
    expect(screen.getByText('No workspaces yet')).toBeInTheDocument();
  });

  it('switches cleanly between Workspaces and Account Setup views', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Account Setup' }));
    expect(screen.getByRole('button', { name: 'Account Setup' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Account Setup' })).toBeInTheDocument();
    expect(screen.getByText('No accounts configured')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Workspaces' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Workspaces' })).toBeInTheDocument();
  });

  it('contains zero hard-coded example workspaces, accounts, or URLs', async () => {
    const user = userEvent.setup();
    const { container } = render(<App />);

    const forbiddenExamples = [
      /python practical/i,
      /dac practical/i,
      /ik realty/i,
      /chatgpt/i,
      /@gmail\.com/i,
      /https?:\/\//i
    ];

    for (const pattern of forbiddenExamples) {
      expect(container.textContent).not.toMatch(pattern);
    }

    await user.click(screen.getByRole('button', { name: 'Account Setup' }));
    for (const pattern of forbiddenExamples) {
      expect(container.textContent).not.toMatch(pattern);
    }
  });
});
