import { Link } from 'react-router-dom';

export default function NotFound() {
  return (
    <main className="ag-wrap" style={{ paddingBlock: 96, textAlign: 'center' }}>
      <h1 className="ag-h1">No bone here.</h1>
      <p className="ag-lead" style={{ marginInline: 'auto' }}>That page does not exist. The roll is on the front page.</p>
      <p>
        <Link className="ag-btn ag-btn--primary" to="/">
          <span>Roll the beacon</span>
        </Link>
      </p>
    </main>
  );
}
