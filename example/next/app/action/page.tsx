import { submitBrowserAction } from "../actions";

export default function ActionPage() {
  return (
    <main>
      <h1>Server Action verification</h1>
      <form action={submitBrowserAction}>
        <label htmlFor="action-value">Submitted value</label>
        <input id="action-value" name="value" defaultValue="form-body-preserved" />
        <label htmlFor="action-upload">Optional small upload</label>
        <input id="action-upload" name="upload" type="file" />
        <button type="submit">Submit action</button>
      </form>
    </main>
  );
}
