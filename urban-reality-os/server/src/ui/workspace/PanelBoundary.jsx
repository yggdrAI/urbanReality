import {Component} from 'react';

/**
 * Keeps one failing panel or control from blanking the whole app. Shows a small
 * glass notice with a way to close the panel, and logs the error for debugging.
 */
export default class PanelBoundary extends Component{
  constructor(props){super(props);this.state={error:null}}
  static getDerivedStateFromError(error){return {error}}
  componentDidCatch(error,info){console.error(`[Urban Reality] ${this.props.name||'Panel'} failed:`,error,info?.componentStack)}
  componentDidUpdate(prev){if(prev.resetKey!==this.props.resetKey&&this.state.error)this.setState({error:null})}
  render(){
    if(!this.state.error)return this.props.children;
    if(this.props.quiet)return null;
    return <div className="ur-panel-error os-surface" role="alert">
      <strong>{this.props.name||'This panel'} couldn’t open</strong>
      <small>{String(this.state.error?.message||this.state.error).slice(0,160)}</small>
      <div className="ur-actions">
        <button type="button" className="ur-btn" onClick={()=>this.setState({error:null})}>Try again</button>
        {this.props.onClose&&<button type="button" className="ur-btn ur-btn--primary" onClick={()=>{this.setState({error:null});this.props.onClose()}}>Close</button>}
      </div>
    </div>;
  }
}
