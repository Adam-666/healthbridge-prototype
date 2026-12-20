import { Component } from 'react';
import { L } from '../i18n.js';
// If one part of a screen fails to draw, only that part is replaced by a short notice; the rest keeps working.
export default class Safe extends Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err) { try { console.error('HealthBridge display error:', err); } catch { /* ignore */ } }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div role="status" style={{ border: '1px dashed #C9A227', background: '#FFF9E6', borderRadius: 12, padding: '10px 12px', margin: '8px 0', fontSize: 14 }}>
        {L('This part could not be shown. Your data is safe; the rest of the page still works.', 'تعذّر عرض هذا الجزء. بياناتكم محفوظة، وبقية الصفحة تعمل.')}{' '}
        <button className="ph-btn" onClick={() => this.setState({ err: null })}>{L('Try again', 'حاول مرة أخرى')}</button>
      </div>
    );
  }
}
