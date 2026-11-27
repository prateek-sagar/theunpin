const capabilities = [
  {
    number: "01",
    title: "Product Engineering",
    description:
      "Custom applications, APIs, backend systems, integrations, and modernization.",
  },
  {
    number: "02",
    title: "DevOps & Platform Engineering",
    description:
      "CI/CD, infrastructure as code, deployment automation, and developer workflows.",
  },
  {
    number: "03",
    title: "Cloud & Infrastructure",
    description:
      "Cloud architecture, migration, capacity planning, and cost optimization.",
  },
  {
    number: "04",
    title: "Reliability & Optimization",
    description:
      "Monitoring, observability, performance analysis, and incident readiness.",
  },
];

export default function Capabilities() {
  return (
    <section className="section section-light" id="capabilities">
      <div className="container">
        <div className="section-head">
          <p className="eyebrow">Capabilities</p>
          <h2>Engineering for what matters most.</h2>
          <p>
            We focus on the engineering areas that directly impact your ability to grow, deliver
            value, and stay profitable.
          </p>
        </div>

        <ul className="service-list">
          {capabilities.map((capability) => (
            <li className="service-row" key={capability.number}>
              <span className="service-number" aria-hidden="true">
                {capability.number}
              </span>
              <div className="service-body">
                <h3 className="service-title">{capability.title}</h3>
                <p className="service-text">{capability.description}</p>
              </div>
              <a className="text-link" href="#contact">
                Discuss this
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
