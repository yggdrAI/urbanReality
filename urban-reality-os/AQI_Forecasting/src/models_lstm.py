"""Optional LSTM sequence model. Disabled by default.

Three years of hourly data per station is enough to train an LSTM, but
lag/rolling tree models are the primary approach: they are faster, easier
to explain, and typically competitive on this tabular problem. Enable with
models.train_lstm: true only when you can afford the extra runtime.
"""

from __future__ import annotations

from src.config import load_config
from src.utils import setup_logging

LOGGER = setup_logging("lstm")


def train_lstm_if_enabled() -> None:
    cfg = load_config()
    if not cfg["models"].get("train_lstm"):
        LOGGER.info("LSTM disabled in config (models.train_lstm=false).")
        return
    try:
        import torch
        from torch import nn
        from torch.utils.data import DataLoader, TensorDataset
    except ImportError:
        LOGGER.warning("PyTorch is not installed; cannot train LSTM.")
        return

    import numpy as np
    import pandas as pd
    from sklearn.preprocessing import StandardScaler

    from src.splits import chronological_split
    from src.train import load_feature_table

    lookback = int(cfg["models"]["lstm_lookback"])
    horizon = 1
    df = load_feature_table().sort_values(["station_id", "timestamp"])
    split = chronological_split(df)
    feature_cols = [c for c in ["aqi", "pm25", "pm10", "temperature", "humidity", "wind_speed"] if c in df.columns]

    def windows(frame: pd.DataFrame):
        xs, ys = [], []
        for _, grp in frame.groupby("station_id"):
            vals = grp[feature_cols].to_numpy(dtype=np.float32)
            target = grp["aqi"].to_numpy(dtype=np.float32)
            for i in range(lookback, len(grp) - horizon):
                xs.append(vals[i - lookback : i])
                ys.append(target[i + horizon - 1])
        if not xs:
            return None, None
        return np.stack(xs), np.asarray(ys)

    X_tr, y_tr = windows(split.train)
    if X_tr is None:
        LOGGER.warning("Not enough rows to build LSTM windows.")
        return
    scaler = StandardScaler()
    n, t, f = X_tr.shape
    X_tr = scaler.fit_transform(X_tr.reshape(-1, f)).reshape(n, t, f)

    class LSTMForecaster(nn.Module):
        def __init__(self, n_features: int, hidden: int):
            super().__init__()
            self.lstm = nn.LSTM(n_features, hidden, batch_first=True)
            self.head = nn.Linear(hidden, 1)

        def forward(self, x):
            out, _ = self.lstm(x)
            return self.head(out[:, -1, :]).squeeze(-1)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = LSTMForecaster(f, int(cfg["models"]["lstm_hidden"])).to(device)
    opt = torch.optim.Adam(model.parameters(), lr=1e-3)
    loss_fn = nn.MSELoss()
    loader = DataLoader(
        TensorDataset(torch.from_numpy(X_tr), torch.from_numpy(y_tr)),
        batch_size=int(cfg["models"]["lstm_batch_size"]),
        shuffle=True,
    )
    model.train()
    for epoch in range(int(cfg["models"]["lstm_epochs"])):
        total = 0.0
        for xb, yb in loader:
            xb, yb = xb.to(device), yb.to(device)
            opt.zero_grad()
            pred = model(xb)
            loss = loss_fn(pred, yb)
            loss.backward()
            opt.step()
            total += float(loss.item()) * len(xb)
        LOGGER.info("LSTM epoch %s loss=%.4f", epoch + 1, total / max(len(X_tr), 1))
    from src.config import resolve_path
    import joblib

    out = resolve_path(cfg["paths"]["models_dir"]) / "trained" / "lstm_h1.pt"
    torch.save({"state_dict": model.state_dict(), "features": feature_cols, "lookback": lookback}, out)
    joblib.dump(scaler, resolve_path(cfg["paths"]["models_dir"]) / "trained" / "lstm_scaler.joblib")
    LOGGER.info("Saved LSTM to %s", out)


if __name__ == "__main__":
    train_lstm_if_enabled()
