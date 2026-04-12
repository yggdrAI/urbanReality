function summarizeRainForecast(data) {
    const hourly = data?.hourly || {};
    const rainSeries = hourly.rain ?? hourly.precipitation ?? [];
    const probabilitySeries = hourly.precipitation_probability ?? [];

    const rainValues = Array.isArray(rainSeries)
        ? rainSeries.map((value) => Number(value)).filter((value) => Number.isFinite(value))
        : [];
    const probabilityValues = Array.isArray(probabilitySeries)
        ? probabilitySeries.map((value) => Number(value)).filter((value) => Number.isFinite(value))
        : [];

    const rainMm = rainValues.length
        ? Math.max(...rainValues)
        : Number(data?.current?.rain ?? data?.current?.precipitation ?? 0);

    const probability = probabilityValues.length
        ? Math.max(...probabilityValues)
        : Number(data?.current?.precipitation_probability ?? 0);

    return {
        rain: Number(rainMm.toFixed(1)),
        probability: Math.max(0, Math.min(100, Math.round(probability)))
    };
}

export async function fetchRainfall(lat, lng, signal) {
    try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        if (signal) {
            signal.addEventListener('abort', () => controller.abort(), { once: true });
        }

        const res = await fetch(
            `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation,rain&hourly=rain,precipitation,precipitation_probability&forecast_days=1&timezone=auto`,
            { signal: controller.signal }
        );
        clearTimeout(timeout);

        if (!res.ok) throw new Error("Rain API failed");

        const data = await res.json();
        return summarizeRainForecast(data);
    } catch (err) {
        console.warn("Rainfall Fetch Error:", err);
        return { rain: 0, probability: 0 };
    }
}
